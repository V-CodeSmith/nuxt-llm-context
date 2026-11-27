"""Filesystem scanning with IDE-style ignore rules.

Ignore inputs, in precedence order (first match wins):
  1. A `.llmignore` file at the project root (gitignore syntax).
  2. User supplied `exclude` patterns (from nuxt.config or CLI, supports `!negation`).
  3. Built-in defaults for build artefacts, binaries, lockfiles and secrets.
  4. User supplied `include` patterns - when present they are the only files that
     may enter the candidate set (still subject to the excludes above).

No third-party dependency is used so the analyzer runs on a bare interpreter.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from typing import Iterable, List, Optional, Pattern, Sequence

# file types the analyzer understands; markdown is opt-in via `includePatterns`
DEFAULT_INCLUDE: List[str] = [
    "**/*.{vue,ts,js,mjs,mts,cjs,cts,jsx,tsx}",
]

DEFAULT_EXCLUDES: List[str] = [
    # module / package artefacts
    "node_modules/",
    ".nuxt/",
    ".output/",
    ".nitro/",
    ".data/",
    ".cache/",
    ".vercel/",
    ".netlify/",
    ".wrangler/",
    ".nuxt-llm-context/",
    # VCS and editors
    ".git/",
    ".github/",
    ".vscode/",
    ".idea/",
    # tests & fixtures
    "**/*.{test,spec}.{js,ts,mjs,mts,cjs,cts,jsx,tsx,vue}",
    "__tests__/",
    "coverage/",
    "test/fixtures/",
    "playwright-report/",
    # binaries & media
    "**/*.{png,jpg,jpeg,gif,webp,avif,ico,icns,bmp,tiff,svg,mp4,webm,mov,mp3,wav,ogg,woff,woff2,ttf,eot,otf,pdf,zip,gz,tar,br}",
    # lockfiles, maps, secrets and logs
    "pnpm-lock.yaml",
    "package-lock.json",
    "yarn.lock",
    "bun.lock",
    "bun.lockb",
    "**/*.{map,min.js,min.css,log}",
    ".env",
    ".env.*",
    "**/*.pem",
    "**/*.key",
    "**/*.p12",
]

# Files that enter the candidate set regardless of the include patterns, because
# they are the entry points an assistant must know about.
ALWAYS_INCLUDE = "nuxt.config.{ts,js,mjs,mts}"

MAX_FILE_BYTES = 512 * 1024


def _translate(pattern: str) -> Pattern[str]:
    """Translate a gitignore-ish glob into a regex over POSIX-style rel paths."""
    negated = pattern.startswith("!")
    if negated:
        pattern = pattern[1:]

    dir_only = pattern.endswith("/")
    pattern = pattern.rstrip("/")
    anchored = "/" in pattern.lstrip("/") or pattern.startswith("/")
    pattern = pattern.lstrip("/")
    # unanchored directory-only patterns match at any depth
    if not anchored and not dir_only and "/" not in pattern:
        pass
    elif not anchored and "/" in pattern:
        pattern = "**/" + pattern if not pattern.startswith("**/") else pattern

    out = ""
    i = 0
    n = len(pattern)
    while i < n:
        c = pattern[i]
        if pattern.startswith("**/", i):
            out += "(?:.*/)?"
            i += 3
        elif pattern.startswith("**", i):
            out += ".*"
            i += 2
        elif c == "*":
            out += "[^/]*"
            i += 1
        elif c == "?":
            out += "[^/]"
            i += 1
        elif c == "{":
            close = pattern.find("}", i)
            if close == -1:
                out += re.escape(c)
                i += 1
            else:
                alts = pattern[i + 1 : close].split(",")
                out += "(?:" + "|".join(re.escape(a) for a in alts) + ")"
                i = close + 1
        elif c == "[":
            close = pattern.find("]", i)
            if close == -1:
                out += re.escape(c)
                i += 1
            else:
                out += pattern[i : close + 1]
                i = close + 1
        else:
            out += re.escape(c)
            i += 1

    if dir_only:
        # matches the directory itself and everything below it
        return re.compile("^" + out + "(?:/.*)?$")
    return re.compile("^" + out + "(?:$|/.*$)" if anchored else "^" + out + "$")


@dataclass
class Rule:
    raw: str
    negated: bool
    regex: Pattern[str]

    @classmethod
    def parse(cls, raw: str) -> Optional["Rule"]:
        raw = raw.strip()
        if not raw or raw.startswith("#"):
            return None
        return cls(raw, raw.startswith("!"), _translate(raw))

    def matches(self, rel: str) -> bool:
        return bool(self.regex.match(rel))


@dataclass
class RuleSet:
    exclude: List[Rule] = field(default_factory=list)
    include: List[Rule] = field(default_factory=list)

    @classmethod
    def build(
        cls,
        root: str,
        include: Sequence[str],
        exclude: Sequence[str],
        extra_excludes: Sequence[str] = (),
        use_llmignore: bool = True,
    ) -> "RuleSet":
        rules: List[Rule] = []
        if use_llmignore:
            llmignore = os.path.join(root, ".llmignore")
            if os.path.isfile(llmignore):
                with open(llmignore, "r", encoding="utf-8", errors="replace") as fh:
                    for line in fh:
                        rule = Rule.parse(line)
                        if rule:
                            rules.append(rule)
        for raw in list(exclude) + list(extra_excludes) + DEFAULT_EXCLUDES:
            rule = Rule.parse(raw)
            if rule:
                rules.append(rule)
        include_rules = [r for r in (Rule.parse(p) for p in include) if r]
        return cls(exclude=[r for r in rules if not r.negated], include=include_rules)

    def is_excluded(self, rel: str) -> bool:
        for rule in self.exclude:
            if rule.matches(rel):
                return True
        return False

    def is_included(self, rel: str) -> bool:
        if not self.include:
            return True
        if any(rule.matches(rel) for rule in _always_rules()):
            return True
        return any(rule.matches(rel) for rule in self.include)


_ALWAYS_RULES: Optional[List[Rule]] = None


def _always_rules() -> List[Rule]:
    """Files that survive an `include` filter because they are entry points."""
    global _ALWAYS_RULES
    if _ALWAYS_RULES is None:
        _ALWAYS_RULES = [r for r in (Rule.parse(p) for p in (ALWAYS_INCLUDE,)) if r]
    return _ALWAYS_RULES


@dataclass
class SourceFile:
    rel: str
    abs: str
    size: int
    lines: int


def _count_lines(path: str) -> int:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            return sum(1 for _ in fh)
    except OSError:
        return 0


def iter_project_files(
    root: str,
    rules: RuleSet,
    max_files: int = 20000,
) -> Iterable[SourceFile]:
    seen = 0
    for dirpath, dirnames, filenames in os.walk(root):
        rel_dir = os.path.relpath(dirpath, root).replace(os.sep, "/")
        rel_dir = "" if rel_dir == "." else rel_dir + "/"

        # prune whole directories early - keeps node_modules traversal at zero
        dirnames[:] = sorted(
            d for d in dirnames if not rules.is_excluded(rel_dir + d + "/")
        )

        for name in sorted(filenames):
            rel = rel_dir + name
            if rules.is_excluded(rel):
                continue
            if not rules.is_included(rel):
                continue
            abs_path = os.path.join(dirpath, name)
            try:
                if not os.path.isfile(abs_path):
                    continue
                size = os.path.getsize(abs_path)
            except OSError:
                continue
            if size == 0 or size > MAX_FILE_BYTES:
                continue
            yield SourceFile(rel, abs_path, size, _count_lines(abs_path))
            seen += 1
            if seen >= max_files:
                return


def read_text(path: str) -> str:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as fh:
            return fh.read()
    except OSError:
        return ""
