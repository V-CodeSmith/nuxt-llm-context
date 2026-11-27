"""Lightweight, regex-based source analysis.

Deliberately not a full parser: the goal is a repo map, not a compiler. It must
stay fast on 5k+ files and never crash on syntax errors, half-written files or
Vue SFCs that mix languages.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Set, Tuple

SCRIPT_EXTS = {".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx"}
VUE_EXTS = {".vue"}
MARKUP_EXTS = {".md", ".mdx"}
STYLE_EXTS = {".css", ".scss", ".sass", ".less", ".styl", ".pcss"}
JSON_EXTS = {".json", ".jsonc", ".json5"}
SERVER_EXTS = SCRIPT_EXTS | {".sql", ".prisma"}
CODE_EXTS = SCRIPT_EXTS | VUE_EXTS
CONFIG_EXTS = SCRIPT_EXTS | JSON_EXTS | {".yaml", ".yml", ".toml"}

# Vue/Nuxt compositional sections
SECTION_RE = re.compile(r"<(template|script|style)\b([^>]*)>", re.IGNORECASE)
IMPORT_RE = re.compile(
    r"""(?:^|[\s;])import\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]"""
    r"""|(?:^|[\s;])export\s+(?:[^'"]*?\s+)?from\s+['"]([^'"]+)['"]"""
    r"""|require\s*\(\s*['"]([^'"]+)['"]\s*\)""",
    re.MULTILINE,
)
DYNAMIC_IMPORT_RE = re.compile(r"""import\s*\(\s*['"`]([^'"`$]+)['"`]\s*\)""")
TAG_RE = re.compile(r"<([A-Za-z][A-Za-z0-9-]*)")
FUNCTION_RE = re.compile(
    r"^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var)\s+([A-Za-z_$][\w$]*)\s*"
    r"(?:=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::\s*[^=]+)?=>|\(([^)]*)\))?",
    re.MULTILINE,
)
CLASS_RE = re.compile(r"^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)", re.MULTILINE)
DEFINE_COMPONENT_RE = re.compile(r"defineComponent\s*\(")
ROUTE_DEFINE_RE = re.compile(r"(?:definePageMeta|defineNuxtRouteMiddleware|useSeoMeta|useHead)\s*\(")
TAILWIND_RE = re.compile(
    r"""(?:\bclass\s*=\s*["']|:class\s*=\s*["']|class:\s*["'])\s*([^"'`]{0,400})""", re.IGNORECASE
)

ROUTE_MARKERS = (
    "definePageMeta",
    "useI18n",
    "useRuntimeConfig",
    "useFetch",
    "useAsyncData",
    "$fetch",
    "useRoute",
    "useRouter",
    "useHead",
    "useSeoMeta",
    "createError",
    "getQuery",
    "readBody",
    "setResponseStatus",
    "defineEventHandler",
    "defineNitroPlugin",
    "defineValidatedHandler",
    "getRouterParam",
    "useAppConfig",
    "useState",
    "useCookie",
)

ROUTING_DIRS = {"pages", "layouts", "middleware", "plugins", "app"}

# Native HTML tags must never be treated as component usage: stripping the
# `Base`/`App` prefix makes `BaseButton` -> `button`, which would otherwise be
# "used" by every plain `<button>` in the project.
NATIVE_TAGS = {
    "a", "abbr", "address", "area", "article", "aside", "audio", "b", "base", "bdi",
    "bdo", "blockquote", "body", "br", "button", "canvas", "caption", "cite", "code",
    "col", "colgroup", "data", "datalist", "dd", "del", "details", "dfn", "dialog",
    "div", "dl", "dt", "em", "embed", "fieldset", "figcaption", "figure", "footer",
    "form", "h1", "h2", "h3", "h4", "h5", "h6", "head", "header", "hgroup", "hr",
    "html", "i", "iframe", "img", "input", "ins", "kbd", "label", "legend", "li",
    "link", "main", "map", "mark", "menu", "meta", "meter", "nav", "noscript",
    "object", "ol", "optgroup", "option", "output", "p", "param", "picture", "pre",
    "progress", "q", "rp", "rt", "ruby", "s", "samp", "script", "section", "select",
    "slot", "small", "source", "span", "strong", "style", "sub", "summary", "sup",
    "table", "tbody", "td", "template", "textarea", "tfoot", "th", "thead", "time",
    "title", "tr", "track", "u", "ul", "var", "video", "wbr",
}


def ext_of(rel: str) -> str:
    return os.path.splitext(rel)[1].lower()


def top_segment(rel: str) -> str:
    return rel.split("/", 1)[0]


def is_config_file(rel: str) -> bool:
    name = os.path.basename(rel)
    return bool(re.match(r"^nuxt\.config\.(ts|js|mjs|mts)$", name)) or name == "app.config.ts"


# Files Nuxt loads by itself: no import statement ever points at them, so they
# must be treated as entry points instead of unreferenced code.
ENTRY_FILES = {"app.vue", "app.ts", "app.js", "error.vue"}


def is_server_file(rel: str) -> bool:
    return rel.startswith("server/")


def module_filename(rel: str) -> str:
    return os.path.splitext(os.path.basename(rel))[0]


def component_aliases(name: str) -> Set[str]:
    """`AppHeader.vue` -> {AppHeader, app-header, appheader, header, layoutheader}."""
    base = name.replace(".vue", "").replace(".ts", "")
    aliases = {base}
    kebab = re.sub(r"(?<!^)(?=[A-Z])", "-", base).lower()
    aliases.add(kebab)
    camel = re.sub(r"-([a-z])", lambda m: m.group(1).upper(), base)
    aliases.add(camel)
    # drop the first PascalCase segment (directory prefix: `layout/Default` -> Default)
    if "/" in base:
        leaf = base.rsplit("/", 1)[-1]
        aliases.add(leaf)
        aliases.add(re.sub(r"(?<!^)(?=[A-Z])", "-", leaf).lower())
    # Nuxt-style shortened prefixes: `AppHeader` -> `header` (used with <Header />)
    for prefix in ("App", "Base", "Ui", "The", "Layout", "Form", "Global"):
        if base.startswith(prefix) and len(base) > len(prefix):
            short = base[len(prefix) :]
            aliases.add(short)
            aliases.add(re.sub(r"(?<!^)(?=[A-Z])", "-", short).lower())
    return {a for a in aliases if a and a.lower() not in NATIVE_TAGS}


@dataclass
class FileAnalysis:
    rel: str
    imports: List[str] = field(default_factory=list)
    functions: List[str] = field(default_factory=list)
    classes: List[str] = field(default_factory=list)
    identifiers: Set[str] = field(default_factory=set)
    tags: Set[str] = field(default_factory=set)
    vue_components: Set[str] = field(default_factory=set)
    markers: Set[str] = field(default_factory=set)
    has_template: bool = False
    has_script_setup: bool = False
    has_tailwind: bool = False
    todo_count: int = 0
    lines: int = 0
    ext: str = ""

    @property
    def import_count(self) -> int:
        return len(self.imports)

    @property
    def function_count(self) -> int:
        return len(self.functions) + len(self.classes)


def analyze_text(rel: str, text: str, line_count: int) -> FileAnalysis:
    ext = ext_of(rel)
    fa = FileAnalysis(rel=rel, ext=ext, lines=line_count)
    if ext in MARKUP_EXTS or ext not in CODE_EXTS:
        fa.todo_count = len(re.findall(r"\bTODO\b|\bFIXME\b", text))
        return fa

    if ext in VUE_EXTS:
        sections: List[Tuple[str, str]] = []
        matches = list(SECTION_RE.finditer(text))
        if not matches:
            sections.append(("script", text))
        for idx, m in enumerate(matches):
            start = m.end()
            end = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
            body = text[start:end]
            close = body.rfind("</" + m.group(1).lower())
            sections.append((m.group(1).lower(), body[:close] if close != -1 else body))
        for kind, body in sections:
            if kind == "template":
                fa.has_template = True
                fa.tags.update(TAG_RE.findall(body))
                if "class=" in body:
                    fa.has_tailwind = True
            elif kind == "script":
                _analyze_script(body, fa)
        # external <script src="x.ts" setup> - very common in Nuxt 4 SFCs
        for m in re.finditer(r"<script\b([^>]*)>", text, re.IGNORECASE):
            attrs = m.group(1)
            if re.search(r"\bsetup\b", attrs):
                fa.has_script_setup = True
            src = re.search(r"""src\s*=\s*['"]([^'"]+)['"]""", attrs)
            if src:
                fa.imports.append(src.group(1))
        fa.imports = list(dict.fromkeys(fa.imports))
        fa.functions = list(dict.fromkeys(fa.functions))[:8]
        fa.todo_count = len(re.findall(r"\bTODO\b|\bFIXME\b", text))
        return fa

    _analyze_script(text, fa)
    fa.functions = list(dict.fromkeys(fa.functions))[:8]
    fa.todo_count = len(re.findall(r"\bTODO\b|\bFIXME\b", text))
    return fa


def _analyze_script(body: str, fa: FileAnalysis) -> None:
    for m in IMPORT_RE.finditer(body):
        spec = m.group(1) or m.group(2) or m.group(3)
        if spec:
            fa.imports.append(spec)
    fa.imports.extend(DYNAMIC_IMPORT_RE.findall(body))
    fa.imports = list(dict.fromkeys(fa.imports))
    for m in FUNCTION_RE.finditer(body):
        name = m.group(1)
        if name and name not in {"from", "default"}:
            fa.functions.append(name)
    for m in CLASS_RE.finditer(body):
        fa.classes.append(m.group(1))
    fa.identifiers = set(re.findall(r"[A-Za-z_$][\w$]*", body))
    for marker in ROUTE_MARKERS:
        if marker in fa.identifiers or marker in body:
            fa.markers.add(marker)
    if DEFINE_COMPONENT_RE.search(body):
        fa.vue_components.add("defineComponent")


def tailwind_classes(text: str) -> Set[str]:
    classes: Set[str] = set()
    for raw in TAILWIND_RE.findall(text):
        for token in raw.split():
            if token and not token.startswith("{") and not re.match(r"^[:@]", token):
                classes.add(token.strip("\"'"))
    return classes
