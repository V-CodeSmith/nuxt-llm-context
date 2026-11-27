"""Edge cases: auto-registered files, dynamic routes, negated excludes, aliases."""

from __future__ import annotations

import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ANALYZER_DIR = os.path.dirname(HERE)
sys.path.insert(0, ANALYZER_DIR)

from graph import analyze_files  # noqa: E402
from report import build_payload, route_of  # noqa: E402
from scan import DEFAULT_INCLUDE, RuleSet, iter_project_files  # noqa: E402

EDGE = os.path.join(HERE, "fixtures", "edge-app")


def analyze(include=None, exclude=()):
    rules = RuleSet.build(EDGE, include=include or DEFAULT_INCLUDE, exclude=list(exclude))
    files = list(iter_project_files(EDGE, rules))
    return files, analyze_files(EDGE, files)


class AutoRegisteredFiles(unittest.TestCase):
    """Nuxt loads these without an import statement, so they are entry points."""

    @classmethod
    def setUpClass(cls):
        cls.files, cls.result = analyze()

    def test_middleware_and_plugins_are_core(self):
        kinds = {rel: n.kind for rel, n in self.result.nodes.items()}
        self.assertEqual(kinds["middleware/auth.ts"], "core")
        self.assertEqual(kinds["plugins/analytics.client.ts"], "core")

    def test_middleware_and_plugins_are_not_dead_code(self):
        dead = set(self.result.dead_code) | set(self.result.unused_components)
        self.assertNotIn("middleware/auth.ts", dead)
        self.assertNotIn("plugins/analytics.client.ts", dead)

    def test_error_vue_is_core(self):
        kinds = {rel: n.kind for rel, n in self.result.nodes.items()}
        self.assertEqual(kinds["error.vue"], "core")

    def test_orphan_component_is_reported(self):
        self.assertIn("components/Orphan.vue", self.result.unused_components)
        self.assertNotIn("components/WidgetCard.vue", self.result.unused_components)


class Routes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        _, cls.result = analyze()

    def test_dynamic_and_nested_routes(self):
        routes = sorted(route_of(rel) for rel in self.result.route_files)
        self.assertEqual(routes, ["/", "/blog", "/blog/[slug]"])

    def test_layouts_are_not_routes(self):
        self.assertFalse(any(rel.startswith("layouts/") for rel in self.result.route_files))


class Exclusions(unittest.TestCase):
    def test_negated_exclude_reincludes(self):
        rules = RuleSet.build(EDGE, include=[], exclude=["legacy/", "!legacy/keep.vue"], use_llmignore=False)
        rels = {f.rel for f in iter_project_files(EDGE, rules)}
        self.assertNotIn("legacy/old.vue", rels)
        self.assertIn("legacy/keep.vue", rels)

    def test_exclude_then_reinclude_directory(self):
        rules = RuleSet.build(EDGE, include=[], exclude=["legacy/", "!legacy/keep.vue"], use_llmignore=False)
        rels = {f.rel for f in iter_project_files(EDGE, rules)}
        self.assertNotIn("legacy/old.vue", rels)

    def test_user_rule_can_override_a_default(self):
        # tests are ignored by default; an explicit negation brings one back
        rules = RuleSet.build(
            ANALYZER_DIR,
            include=["**/*.py"],
            exclude=["!tests/test_edge_cases.py"],
            use_llmignore=False,
        )
        rels = {f.rel for f in iter_project_files(ANALYZER_DIR, rules)}
        self.assertIn("tests/test_edge_cases.py", rels)


class Aliases(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        _, cls.result = analyze()
        cls.payload = build_payload(cls.result)

    def test_hash_components_import_counts_as_usage(self):
        usage = self.payload["componentUsage"]["components/WidgetCard.vue"]
        self.assertIn("pages/blog/index.vue", usage)
        self.assertIn("pages/index.vue", usage)

    def test_root_alias_import_links_composable(self):
        nodes = self.result.nodes
        self.assertIn("pages/blog/index.vue", nodes["utils/format.ts"].imported_by)

    def test_summary_reads_naturally(self):
        from report import ReportOptions, render_llms

        text = render_llms(self.result, ReportOptions())
        self.assertIn("3 routes", text)
        self.assertNotIn("1 routes", text)
        self.assertNotIn("1 files", text)

    def test_tailwind_requires_a_real_dependency(self):
        # class="..." in a template alone must not claim a Tailwind project
        self.assertFalse(self.result.stats["tailwind"])

    def test_payload_keeps_documented_keys(self):
        # `llmsTxt` is added by main.py on top of build_payload()
        for key in ("coreFiles", "componentUsage", "unusedFiles", "treeSummary"):
            self.assertIn(key, self.payload)


if __name__ == "__main__":
    unittest.main()
