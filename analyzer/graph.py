"""Graph construction, file classification and importance ranking.

Pipeline:
  files -> per-file regex analysis -> import graph (+ auto-imported component
  usage + pages->layouts edges) -> weighted PageRank -> classification into
  core / supporting / ignorable -> payload used by report.py.
"""

from __future__ import annotations

import json
import os
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Set, Tuple

import parse
from scan import SourceFile, read_text

LAYER_WEIGHTS: Dict[str, float] = {
    "pages": 1.6,
    "layouts": 1.15,
    "middleware": 1.0,
    "plugins": 1.0,
    "composables": 1.35,
    "server": 1.45,
    "stores": 1.15,
    "utils": 0.95,
    "shared": 1.05,
    "app": 1.25,
}
KIND_CORE = "core"
KIND_SUPPORTING = "supporting"
KIND_IGNORABLE = "ignorable"

DAMPING = 0.85
ITERATIONS = 30
GRAPH_DIRS = {"pages", "layouts", "middleware", "plugins", "composables", "utils", "stores", "shared"}

DIR_LABEL = {
    "pages": "routes",
    "layouts": "layouts",
    "components": "components",
    "composables": "composables",
    "utils": "helpers",
    "stores": "Pinia stores",
    "plugins": "plugins",
    "middleware": "middleware",
    "server": "Nitro server",
    "app": "app root",
    "shared": "shared code",
    "assets": "assets",
    "public": "static assets",
}


@dataclass
class Node:
    rel: str
    size: int
    lines: int
    analysis: parse.FileAnalysis
    kind_dir: str
    role: str
    is_entry: bool = False
    is_config: bool = False
    is_route: bool = False
    imported_by: List[str] = field(default_factory=list)
    score: float = 0.0
    kind: str = KIND_SUPPORTING

    @property
    def tokens(self) -> int:
        return max(1, self.size // 4)


@dataclass
class AnalysisResult:
    root: str
    files: List[SourceFile]
    nodes: Dict[str, Node]
    edges: Dict[str, List[str]]
    component_usage: Dict[str, List[str]]
    unused_components: List[str]
    route_files: List[str]
    dead_code: List[str]
    reachable: Set[str]
    stats: Dict[str, object]


def resolve_import(spec: str, importer: str, files: Set[str], component_index: Dict[str, str]) -> Optional[str]:
    """Map an import specifier to a project-relative file path, if it resolves."""
    if spec.startswith("#"):
        if spec.startswith("#components/"):
            return component_index.get(spec.split("/", 1)[1].lower())
        return None
    if spec.startswith(("~", "@", "/")):
        base = spec.lstrip("~@/")
    elif spec.startswith("."):
        joined = os.path.join(os.path.dirname(importer), spec)
        base = os.path.normpath(joined).replace(os.sep, "/")
        if base.startswith("../"):
            return None
    else:
        return None

    candidates = [
        base,
        base + ".ts",
        base + ".js",
        base + ".mjs",
        base + ".mts",
        base + ".vue",
        base + ".tsx",
        base + ".json",
        base + "/index.ts",
        base + "/index.js",
        base + "/index.vue",
    ]
    for cand in candidates:
        if cand in files:
            return cand
    for prefix in ("app/", "src/"):
        for cand in candidates:
            if prefix + cand in files:
                return prefix + cand
    return None


def classify(rel: str) -> Tuple[str, str]:
    """Return (kind_dir, role)."""
    if parse.is_config_file(rel):
        return rel.split("/", 1)[0], "config"
    if rel in {"app.vue", "app.ts", "app.js"}:
        return "app", "entry"
    if os.path.basename(rel) == "error.vue":
        return "app", "error"
    top = rel.split("/", 1)[0]
    if top in GRAPH_DIRS or top in {"components", "server", "public", "assets"}:
        role = {
            "pages": "page",
            "layouts": "layout",
            "components": "component",
            "server": "server",
            "public": "asset",
            "assets": "asset",
            "composables": "composable",
            "stores": "store",
            "plugins": "plugin",
            "utils": "util",
            "middleware": "middleware",
            "shared": "shared",
        }.get(top, top)
        if rel.startswith("server/api/"):
            role = "api"
        return top, role
    if rel.startswith(("app/", "src/")):
        inner = rel.split("/", 1)[1]
        inner_top = inner.split("/", 1)[0]
        if inner_top in GRAPH_DIRS | {"components", "assets"}:
            return classify(inner)
    if rel.startswith("modules/") or rel.startswith("layers/"):
        return rel.split("/", 1)[0], "module"
    if parse.ext_of(rel) in parse.MARKUP_EXTS:
        return "docs", "docs"
    return top, "other"


def build_component_index(rels: Iterable[str]) -> Dict[str, str]:
    """Map every alias a Nuxt template could use to its file path."""
    index: Dict[str, str] = {}
    for rel in rels:
        if not rel.endswith(".vue") or "/components/" not in "/" + rel:
            continue
        tail = "/" + rel
        if "/components/" not in tail:
            continue
        name = os.path.splitext(os.path.basename(rel))[0]
        parts = tail.split("/components/", 1)[1].rsplit("/", 1)
        prefix = parts[0].split("/")[-1].replace("-", "") if len(parts) == 2 else ""
        prefixed = (prefix[:1].upper() + prefix[1:]) + name if prefix else name
        for alias in parse.component_aliases(prefixed) | parse.component_aliases(name):
            index.setdefault(alias.lower(), rel)
    return index


def analyze_files(root: str, files: List[SourceFile]) -> AnalysisResult:
    analyses: Dict[str, parse.FileAnalysis] = {}
    for f in files:
        analyses[f.rel] = parse.analyze_text(f.rel, read_text(f.abs), f.lines)

    rels = {f.rel for f in files}
    component_index = build_component_index(rels)

    nodes: Dict[str, Node] = {}
    for f in files:
        kind_dir, role = classify(f.rel)
        basename = os.path.basename(f.rel)
        # Nuxt auto-registers plugins, middleware, modules and the error page:
        # nothing imports them, so they are entry points rather than dead code.
        auto_entry = (
            role in {"plugin", "middleware", "module"}
            or basename in parse.ENTRY_FILES
            or f.rel.startswith("server/middleware/")
        )
        nodes[f.rel] = Node(
            rel=f.rel,
            size=f.size,
            lines=f.lines,
            analysis=analyses[f.rel],
            kind_dir=kind_dir,
            role=role,
            is_entry=role in {"entry", "config", "module"} or auto_entry,
            is_config=role == "config",
            is_route=role in {"page", "layout"},
        )

    # --- explicit imports ------------------------------------------------------
    edges: Dict[str, List[str]] = {rel: [] for rel in rels}
    for rel in rels:
        for spec in analyses[rel].imports:
            target = resolve_import(spec, rel, rels, component_index)
            if target and target != rel and target not in edges[rel]:
                edges[rel].append(target)

    # --- auto-imported components (Nuxt needs no import statement) -------------
    component_usage: Dict[str, List[str]] = defaultdict(list)
    for rel in sorted(rels):
        fa = analyses[rel]
        if not fa.has_template:
            continue
        for tag in sorted(fa.tags):
            target = component_index.get(tag.lower())
            if not target or target == rel:
                continue
            if rel not in component_usage[target]:
                component_usage[target].append(rel)
            if target not in edges[rel]:
                edges[rel].append(target)

    # pages render through layouts even when the template does not name one
    layouts = [rel for rel, n in nodes.items() if n.role == "layout"]
    for rel, node in nodes.items():
        if node.is_route and node.role == "page":
            for layout in layouts:
                if layout not in edges[rel]:
                    edges[rel].append(layout)

    reverse: Dict[str, List[str]] = defaultdict(list)
    for src, targets in edges.items():
        for t in targets:
            reverse[t].append(src)
    for rel, node in nodes.items():
        node.imported_by = sorted(set(reverse.get(rel, [])))

    # --- weighted PageRank -----------------------------------------------------
    weights: Dict[str, float] = {}
    for rel, node in nodes.items():
        base = max(1.0, node.lines) ** 0.35
        w = base * LAYER_WEIGHTS.get(node.kind_dir, 0.75)
        if node.is_config:
            w *= 2.0
        if rel == "app.vue":
            w *= 2.0
        elif node.is_entry:
            w *= 1.5
        weights[rel] = w
    total_weight = sum(weights.values()) or 1.0

    rank: Dict[str, float] = {rel: weights[rel] / total_weight for rel in rels}
    for _ in range(ITERATIONS):
        nxt: Dict[str, float] = {rel: -(1.0 - DAMPING) * weights[rel] / total_weight for rel in rels}
        for rel in rels:
            targets = edges[rel]
            if not targets:
                continue
            share = DAMPING * rank[rel] * weights[rel] / total_weight
            link_w = sum(max(1.0, nodes[t].lines) ** 0.3 for t in targets)
            for t in targets:
                nxt[t] += share * (max(1.0, nodes[t].lines) ** 0.3) / link_w
        rank = nxt
    rank_total = sum(rank.values()) or 1.0
    for rel in rels:
        nodes[rel].score = rank[rel] / rank_total

    # --- reachability from real entry points ----------------------------------
    reachable: Set[str] = set()
    frontier = [rel for rel, n in nodes.items() if n.is_entry or n.is_route]
    while frontier:
        cur = frontier.pop()
        if cur in reachable:
            continue
        reachable.add(cur)
        frontier.extend(t for t in edges.get(cur, []) if t not in reachable)

    # --- classification --------------------------------------------------------
    unused_components: List[str] = []
    dead_code: List[str] = []
    for rel, node in nodes.items():
        top = node.kind_dir
        if top in {"public", "assets", "docs"}:
            node.kind = KIND_IGNORABLE
            continue
        if node.is_config or node.is_entry or node.is_route or node.role in {"layout", "page"}:
            node.kind = KIND_CORE
            continue
        if node.role in {"component", "composable", "util", "store", "plugin", "middleware", "shared"}:
            if node.imported_by or component_usage.get(rel):
                node.kind = KIND_CORE if node.score >= 0.012 else KIND_SUPPORTING
            else:
                node.kind = KIND_SUPPORTING
                if rel.endswith(".vue"):
                    unused_components.append(rel)
                else:
                    dead_code.append(rel)
            continue
        if node.role in {"server", "api"}:
            node.kind = KIND_CORE
            continue
        if node.kind_dir in GRAPH_DIRS:
            node.kind = KIND_CORE if node.imported_by else KIND_SUPPORTING
            continue
        # loose root files: config-ish and README stay core, the rest supportive
        node.kind = KIND_CORE if rel.lower().startswith(("readme", "package.json")) else KIND_SUPPORTING
        if not node.imported_by and rel.endswith((".ts", ".js")) and top not in {"modules"}:
            dead_code.append(rel)

    unused_components.sort()
    dead_code.sort()
    route_files = sorted(rel for rel, n in nodes.items() if n.is_route and n.role == "page")

    deps = _package_deps(root)
    tailwind = bool(
        deps & {"tailwindcss", "@nuxtjs/tailwindcss", "@tailwindcss/vite", "@tailwindcss/nuxt", "@tailwindcss/postcss"}
    ) or any(
        os.path.isfile(os.path.join(root, name))
        for name in ("tailwind.config.ts", "tailwind.config.js", "tailwind.config.mjs", "tailwind.config.cjs")
    )

    stats: Dict[str, object] = {
        "fileCount": len(files),
        "totalLines": sum(f.lines for f in files),
        "tailwind": tailwind,
        "moduleCount": sum(1 for n in nodes.values() if n.kind_dir == "modules"),
        "apiRoutes": sum(1 for n in nodes.values() if n.role == "api"),
        "locales": sorted({os.path.basename(n.rel) for n in nodes.values() if "/locales/" in n.rel}),
        "components": sum(1 for n in nodes.values() if n.role == "component"),
        "composables": sum(1 for n in nodes.values() if n.role == "composable"),
        "typescript": any(n.rel.endswith((".ts", ".mts")) for n in nodes.values()),
        "hasI18n": any("/locales/" in n.rel or "/i18n/" in n.rel for n in nodes.values()),
    }

    return AnalysisResult(
        root=root,
        files=files,
        nodes=nodes,
        edges=edges,
        component_usage=dict(component_usage),
        unused_components=unused_components,
        route_files=route_files,
        dead_code=dead_code,
        reachable=reachable,
        stats=stats,
    )


def _package_deps(root: str) -> Set[str]:
    """Dependency names from package.json, used for framework detection."""
    path = os.path.join(root, "package.json")
    try:
        with open(path, "r", encoding="utf-8") as fh:
            pkg = json.load(fh)
    except (OSError, ValueError):
        return set()
    deps: Set[str] = set()
    for key in ("dependencies", "devDependencies"):
        section = pkg.get(key)
        if isinstance(section, dict):
            deps.update(section.keys())
    return deps


def structure_lines(result: AnalysisResult, max_files: int = 80) -> List[str]:
    """Compact directory listing of the most relevant files, largest first."""
    candidates = [n for n in result.nodes.values() if n.kind != KIND_IGNORABLE]
    candidates.sort(key=lambda n: (-n.score, n.rel))
    by_dir: Dict[str, List[Node]] = {}
    for node in candidates:
        parent = os.path.dirname(node.rel) or "."
        by_dir.setdefault(parent, []).append(node)

    lines: List[str] = []
    budget = max_files
    ranked_dirs = sorted(by_dir.items(), key=lambda kv: (-len(kv[1]), kv[0].count("/"), kv[0]))
    for directory, members in ranked_dirs:
        if budget <= 0:
            break
        members.sort(key=lambda n: (-n.score, n.rel))
        shown = members[:budget]
        budget -= len(shown)
        head = "./" if directory == "." else f"{directory}/"
        label = DIR_LABEL.get(directory.split("/")[0], directory.split("/")[0])
        if directory == ".":
            label = "project root"
        count = f"{len(members)} file{'s' if len(members) != 1 else ''}"
        lines.append(f"{head} ({count}) - {label}")
        unused = set(result.unused_components)
        for node in shown:
            parts = [f"{node.lines}L"]
            if node.analysis.function_count:
                parts.append(f"{node.analysis.function_count} exports")
            if node.imported_by:
                parts.append(f"{len(node.imported_by)} importer{'s' if len(node.imported_by) > 1 else ''}")
            if node.rel in unused:
                parts.append("obsolete")
            lines.append(f"  {os.path.basename(node.rel)} ({', '.join(parts)})")
        if len(members) > len(shown):
            lines.append(f"  ... +{len(members) - len(shown)} more")
    return lines
