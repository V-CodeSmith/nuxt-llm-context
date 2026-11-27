"""Analyzer tests. Run with `python -m unittest discover -s analyzer/tests`."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ANALYZER_DIR = os.path.dirname(HERE)
sys.path.insert(0, ANALYZER_DIR)

from graph import analyze_files, build_component_index, resolve_import  # noqa: E402
from scan import DEFAULT_INCLUDE, RuleSet, iter_project_files  # noqa: E402

FIXTURE = os.path.join(HERE, "fixtures", "nuxt-app")


def analyze_fixture():
    rules = RuleSet.build(FIXTURE, include=DEFAULT_INCLUDE, exclude=[])
    files = list(iter_project_files(FIXTURE, rules))
    return files, analyze_files(FIXTURE, files)


class ScanTests(unittest.TestCase):
    def test_default_excludes(self):
        files, _ = analyze_fixture()
        rels = {f.rel for f in files}
        self.assertIn("pages/index.vue", rels)
        self.assertIn("nuxt.config.ts", rels)
        self.assertNotIn("pages/index.test.ts", rels, "test files are ignored by default")
        self.assertNotIn("public/logo.png", rels, "binaries are ignored by default")
        self.assertNotIn("README.md", rels, "markdown is opt-in via includePatterns")

    def test_include_narrows_candidates(self):
        rules = RuleSet.build(FIXTURE, include=["pages/**"], exclude=[])
        rels = {f.rel for f in iter_project_files(FIXTURE, rules)}
        self.assertIn("pages/about.vue", rels)
        self.assertNotIn("components/ProductCard.vue", rels)
        self.assertIn("nuxt.config.ts", rels, "config is always included")

    def test_exclude_glob_brace(self):
        rules = RuleSet.build(FIXTURE, include=[], exclude=["components/*.vue"], use_llmignore=False)
        rels = {f.rel for f in iter_project_files(FIXTURE, rules)}
        self.assertNotIn("components/AppHeader.vue", rels)
        self.assertIn("components/base/BaseButton.vue", rels)

    def test_llmignore(self):
        with tempfile.TemporaryDirectory() as tmp:
            os.makedirs(os.path.join(tmp, "pages"))
            os.makedirs(os.path.join(tmp, "legacy"))
            for rel in ("pages/index.vue", "legacy/old.vue", "nuxt.config.ts"):
                path = os.path.join(tmp, rel)
                with open(path, "w", encoding="utf-8") as fh:
                    fh.write("<template><div /></template>\n")
            with open(os.path.join(tmp, ".llmignore"), "w", encoding="utf-8") as fh:
                fh.write("# ignore legacy\nlegacy/\n")
            rules = RuleSet.build(tmp, include=[], exclude=[])
            rels = {f.rel for f in iter_project_files(tmp, rules)}
            self.assertNotIn("legacy/old.vue", rels)
            self.assertIn("pages/index.vue", rels)


class GraphTests(unittest.TestCase):
    def test_component_index_aliases(self):
        index = build_component_index(
            ["components/AppHeader.vue", "components/base/BaseButton.vue", "pages/index.vue"]
        )
        self.assertEqual(index["app-header"], "components/AppHeader.vue")
        self.assertEqual(index["appheader"], "components/AppHeader.vue")
        self.assertEqual(index["basebutton"], "components/base/BaseButton.vue")
        self.assertNotIn("pages/index.vue", index.values())
        # native tags are never component aliases (no `<header>` -> AppHeader match)
        self.assertNotIn("header", index)
        self.assertNotIn("button", index)

    def test_resolve_import(self):
        files = {"composables/useAuth.ts", "utils/format.ts", "pages/index.vue"}
        self.assertEqual(
            resolve_import("~/composables/useAuth", "pages/index.vue", files, {}),
            "composables/useAuth.ts",
        )
        self.assertEqual(
            resolve_import("../utils/format", "composables/useAuth.ts", files, {}),
            "utils/format.ts",
        )
        self.assertIsNone(resolve_import("vue", "pages/index.vue", files, {}))
        self.assertIsNone(resolve_import("#app", "pages/index.vue", files, {}))


class AnalysisTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files, cls.result = analyze_fixture()

    def test_core_and_unused(self):
        unused = set(self.result.unused_components)
        self.assertIn("components/OldButton.vue", unused)
        self.assertNotIn("components/AppHeader.vue", unused)
        self.assertNotIn("components/base/BaseButton.vue", unused)
        self.assertIn("pages/index.vue", self.result.reachable)
        self.assertIn("nuxt.config.ts", self.result.reachable)

    def test_component_usage(self):
        usage = self.result.component_usage
        self.assertIn("pages/index.vue", usage["components/AppHeader.vue"])
        self.assertIn("layouts/default.vue", usage["components/AppHeader.vue"])
        self.assertIn("pages/index.vue", usage["components/ProductCard.vue"])
        self.assertIn("pages/index.vue", usage["components/base/BaseButton.vue"])

    def test_classification(self):
        kinds = {rel: n.kind for rel, n in self.result.nodes.items()}
        self.assertEqual(kinds["nuxt.config.ts"], "core")
        self.assertEqual(kinds["pages/index.vue"], "core")
        self.assertEqual(kinds["server/api/products.get.ts"], "core")
        self.assertEqual(kinds["components/OldButton.vue"], "supporting")

    def test_assets_are_ignorable(self):
        rules = RuleSet.build(FIXTURE, include=[], exclude=[])
        files = list(iter_project_files(FIXTURE, rules))
        result = analyze_files(FIXTURE, files)
        kinds = {rel: n.kind for rel, n in result.nodes.items()}
        self.assertEqual(kinds["assets/css/main.css"], "ignorable")
        self.assertEqual(kinds["README.md"], "ignorable")

    def test_routes(self):
        self.assertEqual(
            self.result.route_files, ["pages/about.vue", "pages/index.vue"]
        )


class CliTests(unittest.TestCase):
    def test_stdin_contract(self):
        request = {"root": FIXTURE, "include": [], "exclude": []}
        proc = subprocess.run(
            [sys.executable, os.path.join(ANALYZER_DIR, "main.py")],
            input=json.dumps(request),
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        payload = json.loads(proc.stdout)
        for key in ("coreFiles", "componentUsage", "unusedFiles", "treeSummary", "llmsTxt"):
            self.assertIn(key, payload)
        self.assertIsInstance(payload["componentUsage"], dict)
        self.assertIn("components/OldButton.vue", payload["unusedFiles"])
        self.assertTrue(payload["llmsTxt"].startswith("# fixture-nuxt-app"))
        self.assertIn("## Core files", payload["llmsTxt"])
        self.assertIn("```", payload["llmsTxt"])

    def test_root_args(self):
        proc = subprocess.run(
            [sys.executable, os.path.join(ANALYZER_DIR, "main.py"), "--root", FIXTURE],
            capture_output=True,
            text=True,
            encoding="utf-8",
            stdin=subprocess.DEVNULL,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("coreFiles", json.loads(proc.stdout))

    def test_bad_root_is_json_error(self):
        proc = subprocess.run(
            [sys.executable, os.path.join(ANALYZER_DIR, "main.py"), "--root", "/nope/not/here"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            stdin=subprocess.DEVNULL,
        )
        self.assertEqual(proc.returncode, 1)
        self.assertFalse(json.loads(proc.stdout)["ok"])

    def test_write_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            request = {"root": FIXTURE, "write": True, "outputPath": os.path.join(tmp, "llms.txt")}
            proc = subprocess.run(
                [sys.executable, os.path.join(ANALYZER_DIR, "main.py")],
                input=json.dumps(request),
                capture_output=True,
                text=True,
                encoding="utf-8",
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            self.assertTrue(os.path.isfile(os.path.join(tmp, "llms.txt")))

    def test_empty_include_uses_code_defaults(self):
        request = {"root": FIXTURE, "include": [], "exclude": []}
        proc = subprocess.run(
            [sys.executable, os.path.join(ANALYZER_DIR, "main.py")],
            input=json.dumps(request),
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        payload = json.loads(proc.stdout)
        paths = {f["path"] for f in payload["files"]}
        self.assertNotIn("README.md", paths, "markdown must not enter an unfiltered scan")
        self.assertNotIn("package.json", paths)
        self.assertEqual(payload["stats"]["fileCount"], 11)

    def test_include_matching_nothing_is_an_error(self):
        request = {"root": FIXTURE, "include": ["nope/**"]}
        proc = subprocess.run(
            [sys.executable, os.path.join(ANALYZER_DIR, "main.py")],
            input=json.dumps(request),
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        self.assertEqual(proc.returncode, 1)
        payload = json.loads(proc.stdout)
        self.assertFalse(payload["ok"])
        self.assertIn("matched no files", payload["error"])

    def test_budget_is_actually_met(self):
        request = {"root": FIXTURE, "maxTokens": 300}
        proc = subprocess.run(
            [sys.executable, os.path.join(ANALYZER_DIR, "main.py")],
            input=json.dumps(request),
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        payload = json.loads(proc.stdout)
        self.assertLessEqual(payload["tokenEstimate"], 300)
        self.assertNotIn("## Component / composable usage\n\n\n", payload["llmsTxt"])

    def test_token_budget_respected(self):
        from report import ReportOptions, estimate_tokens, render_llms

        files = list(iter_project_files(FIXTURE, RuleSet.build(FIXTURE, [], [])))
        result = analyze_files(FIXTURE, files)
        full = render_llms(result, ReportOptions())
        trimmed = render_llms(result, ReportOptions(max_tokens=120))
        self.assertLess(estimate_tokens(trimmed), estimate_tokens(full))
        self.assertNotIn("## Structure", trimmed)
        self.assertIn("## Core files", trimmed)


class CodecTests(unittest.TestCase):
    def test_round_trip(self):
        from codec import decode, encode

        text = "# Ünïcode project\n\n> café — 日本語\n" + "line\n" * 200
        encoded = encode(text)
        self.assertTrue(encoded.startswith("z1."))
        self.assertTrue(all(c.isalnum() or c in "-_." for c in encoded))
        self.assertEqual(decode(encoded), text)
        self.assertLess(len(encoded), len(text))


if __name__ == "__main__":
    unittest.main()
