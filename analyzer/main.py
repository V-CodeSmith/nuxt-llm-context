#!/usr/bin/env python3
"""nuxt-llm-context analyzer.

Reads one JSON request object from stdin (or from `--request <file>` / argv) and
writes one JSON object to stdout:

    { "root": str, "include": [str], "exclude": [str], "title"?: str, ...
      "write"?: bool, "outputPath"?: str, "writeAgents"?: bool,
      "maxCore": int, "maxTokens": int, "structure": bool, "routeList": bool,
      "deadCode": bool, "shareUrl": bool }

Response keeps the original contract (`coreFiles`, `componentUsage`,
`unusedFiles`, `treeSummary`) and adds the generated `llmsTxt` plus extras.

Nothing is ever written to stdout except the JSON payload; progress goes to
stderr so the Node side can stream it.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import traceback
from typing import Any, Dict, List, Optional

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from graph import analyze_files  # noqa: E402
from report import (  # noqa: E402
    ReportOptions,
    build_payload,
    estimate_tokens,
    render_agents_md,
    render_llms,
    render_share_url,
)
from scan import DEFAULT_INCLUDE, RuleSet, iter_project_files  # noqa: E402

ANALYZER_VERSION = "0.1.0"


class AnalyzerError(Exception):
    pass


def log(msg: str) -> None:
    sys.stderr.write(msg.rstrip() + "\n")
    sys.stderr.flush()


def _as_list(value: Any, default: Optional[List[str]] = None) -> List[str]:
    if value is None:
        return list(default or [])
    if isinstance(value, str):
        return [value]
    if isinstance(value, (list, tuple)):
        return [str(v) for v in value if str(v)]
    raise AnalyzerError("expected a string or list of strings")


def _as_bool(value: Any, default: bool) -> bool:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in {"1", "true", "yes", "on"}


def normalize_request(raw: Any) -> Dict[str, Any]:
    if not isinstance(raw, dict):
        raise AnalyzerError("request must be a JSON object")
    root = raw.get("root") or os.getcwd()
    if not isinstance(root, str):
        raise AnalyzerError("`root` must be a string")
    root = os.path.abspath(os.path.expanduser(root))
    if not os.path.isdir(root):
        raise AnalyzerError(f"root directory does not exist: {root}")

    # An empty include list means "use the defaults": returning [] here would
    # silently widen the scan to README/JSON/CSS files.
    include = _as_list(raw.get("include")) or list(DEFAULT_INCLUDE)
    exclude = _as_list(raw.get("exclude"))
    return {
        "root": root,
        "include": include,
        "exclude": exclude,
        "title": raw.get("title"),
        "summary": raw.get("summary"),
        "maxCore": int(raw.get("maxCore") or 20),
        "maxTokens": int(raw.get("maxTokens") or 1200),
        "structure": _as_bool(raw.get("structure"), True),
        "routeList": _as_bool(raw.get("routeList"), True),
        "deadCode": _as_bool(raw.get("deadCode"), True),
        "shareUrl": _as_bool(raw.get("shareUrl"), False),
        "write": _as_bool(raw.get("write"), False),
        "outputPath": raw.get("outputPath") or "llms.txt",
        "writeAgents": _as_bool(raw.get("writeAgents"), False),
        "useLlmignore": _as_bool(raw.get("useLlmignore"), True),
        "failOnUnused": _as_bool(raw.get("failOnUnused"), False),
    }


def resolve_output(root: str, output_path: str) -> str:
    path = output_path
    if not os.path.isabs(path):
        path = os.path.join(root, path)
    path = os.path.normpath(path)
    parent = os.path.dirname(path)
    if parent and not os.path.isdir(parent):
        raise AnalyzerError(f"output directory does not exist: {parent}")
    return path


def run(request: Dict[str, Any]) -> Dict[str, Any]:
    started = time.perf_counter()
    root = request["root"]
    log(f"nuxt-llm-context: scanning {root}")

    rules = RuleSet.build(
        root,
        include=request["include"],
        exclude=request["exclude"],
        use_llmignore=request["useLlmignore"],
    )
    files = list(iter_project_files(root, rules))
    if not files:
        raise AnalyzerError(
            "no source files matched. Check `include` / `exclude` in llms.config.ts."
        )
    always_named = {"nuxt.config.ts", "nuxt.config.js", "nuxt.config.mjs", "nuxt.config.mts"}
    explicit_include = bool(_as_list(request.get("include")))
    if explicit_include and all(os.path.basename(f.rel) in always_named for f in files):
        raise AnalyzerError(
            "includePatterns matched no files (only nuxt.config was kept). "
            f"Patterns: {', '.join(request['include'])}"
        )
    log(f"nuxt-llm-context: analysing {len(files)} files")

    result = analyze_files(root, files)
    options = ReportOptions(
        title=request["title"],
        summary=request["summary"],
        max_core=request["maxCore"],
        max_tokens=request["maxTokens"],
        structure=request["structure"],
        route_list=request["routeList"],
        dead_code=request["deadCode"],
    )
    text = render_llms(result, options)

    payload = build_payload(result)
    payload["llmsTxt"] = text
    payload["tokenEstimate"] = estimate_tokens(text)
    payload["version"] = ANALYZER_VERSION
    payload["durationMs"] = round((time.perf_counter() - started) * 1000)
    if request["shareUrl"]:
        payload["shareUrl"] = render_share_url(text)

    written: List[str] = []
    if request["write"]:
        out_path = resolve_output(root, request["outputPath"])
        with open(out_path, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
        written.append(out_path)
        if request["writeAgents"]:
            agents = os.path.join(os.path.dirname(out_path) or root, "AGENTS.md")
            if os.path.exists(agents):
                log(f"nuxt-llm-context: AGENTS.md already exists, left untouched ({agents})")
            else:
                with open(agents, "w", encoding="utf-8", newline="\n") as fh:
                    fh.write(render_agents_md(text))
                written.append(agents)
        log(f"nuxt-llm-context: wrote {', '.join(written)}")

    payload["written"] = written
    payload["ok"] = True
    if request["failOnUnused"] and result.unused_components:
        payload["ok"] = False
        payload["error"] = f"{len(result.unused_components)} unreferenced component(s) found"
    return payload


def read_request(args: argparse.Namespace) -> Any:
    if args.request:
        with open(args.request, "r", encoding="utf-8") as fh:
            return json.load(fh)
    piped = not sys.stdin.isatty()
    if args.stdin or piped:
        raw = sys.stdin.read()
        if not raw.strip():
            if args.root:
                return {"root": args.root, "include": args.include, "exclude": args.exclude}
            raise AnalyzerError("empty stdin: expected a JSON request body")
        return json.loads(raw)
    return {
        "root": args.root or os.getcwd(),
        "include": args.include,
        "exclude": args.exclude,
    }


def parse_args(argv: List[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="nuxt-llm-context-analyzer",
        description="Analyse a Nuxt project and emit llms.txt context as JSON.",
    )
    parser.add_argument("--root", help="project root (default: cwd)")
    parser.add_argument("--include", action="append", help="include glob (repeatable)")
    parser.add_argument("--exclude", action="append", help="exclude glob (repeatable)")
    parser.add_argument("--request", help="path to a JSON request file")
    parser.add_argument(
        "--stdin",
        action="store_true",
        help="read the JSON request from stdin (default when stdin is piped)",
    )
    parser.add_argument("--version", action="version", version=ANALYZER_VERSION)
    return parser.parse_args(argv)


def main(argv: Optional[List[str]] = None) -> int:
    args = parse_args(argv if argv is not None else sys.argv[1:])
    try:
        request = normalize_request(read_request(args))
        payload = run(request)
    except AnalyzerError as err:
        json.dump({"ok": False, "error": str(err)}, sys.stdout)
        sys.stdout.write("\n")
        log(f"error: {err}")
        return 1
    except json.JSONDecodeError as err:
        json.dump({"ok": False, "error": f"invalid JSON request: {err}"}, sys.stdout)
        sys.stdout.write("\n")
        return 1
    except Exception:  # noqa: BLE001 - always answer with JSON
        detail = traceback.format_exc()
        json.dump({"ok": False, "error": "analyzer crashed", "details": detail}, sys.stdout)
        sys.stdout.write("\n")
        log(detail)
        return 1

    json.dump(payload, sys.stdout, ensure_ascii=False)
    sys.stdout.write("\n")
    sys.stdout.flush()
    return 0 if payload.get("ok", True) else 2


if __name__ == "__main__":
    sys.exit(main())
