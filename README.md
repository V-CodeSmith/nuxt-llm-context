# @yourscope/nuxt-llm-context

Generate a **compressed `llms.txt` repo map** for Nuxt projects so AI coding
assistants (Cursor, Copilot, Windsurf, Claude Code, Codex) read the files that
matter and skip the rest.

Most repos give an assistant either too little (it guesses filenames) or too much
(every file in the prompt). This tool analyses your Nuxt app — import graph,
auto-imported components, routes, dead code — and emits one small Markdown file
that says *which files are core, how they are used, and what to ignore*.

On the bundled fixture it turns ~900 tokens of source into a ~700-token map that
still names every entry point; on a real app the ratio is far better because the
map stops growing with file bodies and only tracks structure.

```
# my-shop

> Nuxt 4, TypeScript, Tailwind project, 84 source files, 31 components, 12 routes.

## Core files — always read before editing

- `nuxt.config.ts`: project config (28 lines)
- `app.vue`: application entry (12 lines)
- `pages/index.vue`: route `/` (96 lines, used by `layouts/default.vue`)
- `composables/useAuth.ts`: composable (auto-imported) (54 lines, used by `components/AppHeader.vue`, `pages/checkout.vue`)
...
```

## Install

```bash
npm install -D @yourscope/nuxt-llm-context
```

The analyzer is Python (standard library only). If no CPython ≥ 3.9 is found, a
private interpreter is fetched through [uv](https://docs.astral.sh/uv/) on first
run — user-local, no admin rights, no pip installs. Override with
`pythonPath` or `LLM_CONTEXT_PYTHON`.

## Use it as a Nuxt module

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@yourscope/nuxt-llm-context'],
  llmContext: {
    outputPath: 'llms.txt',
    maxTokens: 1200,
  },
})
```

With the module installed you get:

- **`/__llm-context/scan`** — dev-only JSON endpoint that runs the analyzer
  (`?write=1` also writes the file).
- **`useLLMContext()`** — auto-imported composable: `{ result, pending, error, ready, scan() }`.
- **`$llmContext`** — the same API from the plugin, for `useNuxtApp().$llmContext`.
- **`runOnBuild`** — regenerate `llms.txt` during `nuxt build`.
- **`watch`** — regenerate while `nuxt dev` runs (1.5 s debounce).

### Module options

| Option | Default | Meaning |
| --- | --- | --- |
| `outputPath` | `llms.txt` | Output file, relative to the Nuxt root |
| `includePatterns` | `[]` | Only these globs (empty = all `.vue/.ts/.js`) |
| `excludePatterns` | `[]` | Skip these globs; `!pattern` re-includes |
| `pythonPath` | auto | Explicit CPython ≥ 3.9 |
| `maxTokens` | `1200` | Soft ceiling; sections shrink until it fits |
| `maxCore` | `20` | Files listed in "Core files" |
| `structure` | `true` | Directory-tree section |
| `routeList` | `true` | Route table |
| `deadCode` | `true` | Unreferenced-files report |
| `shareUrl` | `false` | Emit a compressed playground URL in the JSON payload |
| `writeAgents` | `false` | Also write `AGENTS.md` (never overwrites) |
| `runOnBuild` | `false` | Scan during `nuxt build` |
| `watch` | `false` | Rescan on file changes in dev |
| `devRoute` | `true` | Register `/__llm-context/scan` |
| `enabled` | `true` | Master switch |

## Use the CLI (no module needed)

```bash
npx nuxt-llm-context scan           # write llms.txt
npx nuxt-llm-context scan --stdout  # preview without writing
npx nuxt-llm-context init           # create llms.config.ts + .llmignore
```

```
--root <dir>        project root                --include <glob>   repeatable
--config <file>     explicit config              --exclude <glob>   repeatable
--output, -o        output path                  --python <path>    interpreter
--max-tokens <n>    token ceiling                --max-core <n>     core section size
--write-agents      also write AGENTS.md         --share-url        playground link
--no-structure      drop the tree                --no-routes        drop route table
--no-dead-code      drop unused report           --fail-on-unused   exit 2 in CI
--stdout            print, don't write           --no-write         analyse only
--json              full JSON payload            --quiet            errors only
```

Exit codes: `0` success, `1` failure (bad root, python missing, …), `2` when
`--fail-on-unused` finds unreferenced components.

`llms.config.{ts,js,mjs,json}` is picked up automatically; `llmContext` in
`nuxt.config` is read too, and CLI flags win over both.

## What the analyzer does

| Step | Detail |
| --- | --- |
| Scan | Walks the tree with gitignore-style rules; `.llmignore` at the root plus built-ins skip `node_modules`, `.nuxt`, `.output`, tests, lockfiles, binaries and `.env*` |
| Parse | Regex analysis of SFC blocks, imports, exports, template tags (no full parser, so it never crashes on broken files) |
| Graph | Explicit imports + **auto-imported component usage** (Nuxt needs no `import` statement), plus page → layout edges |
| Rank | Weighted PageRank over the graph, biased by layer (`pages`, `composables`, `server` …) and file size |
| Classify | `core` (entry, config, route, used), `supporting`, `ignorable` (assets, docs) |
| Report | `llms.txt` + optional `AGENTS.md`, plus JSON for tooling |

The JSON contract:

```json
{
  "coreFiles": ["pages/index.vue", "composables/useAuth.ts"],
  "componentUsage": { "AppHeader.vue": ["pages/index.vue"] },
  "unusedFiles": ["components/OldButton.vue"],
  "treeSummary": "components/ (3 files) - components\n  AppHeader.vue (10L, 2 importers)\n  ...",
  "llmsTxt": "# my-app\n\n> ...",
  "tokenEstimate": 712,
  "stats": { "fileCount": 84, "totalLines": 5104, "tailwind": true },
  "routes": ["pages/index.vue"],
  "deadCode": [],
  "files": [{ "path": "pages/index.vue", "kind": "core", "score": 0.032 }]
}
```

Native HTML tags are never treated as components (`<button>` does not "use"
`BaseButton.vue`); `AppHeader` still matches `<AppHeader>` and `<app-header>`.

## Playground

`playground/` is a Nuxt 4 + Pinia app that scans itself through the dev route and
shows core files, component usage, unreferenced files, the generated Markdown and
the token budget.

```bash
npm install
npm run build       # the playground loads the built module
npm run dev         # http://localhost:3000
```

## Development

```bash
npm run build        # unbuild → dist/ (module, core, cli args, runtime)
npm test             # vitest (JS) + unittest (Python analyzer)
npm run typecheck    # tsc --noEmit
```

```
src/module.ts              defineNuxtModule: runtime config, plugin, dev route, hooks
src/core/                  python resolution, analyzer bridge, config loading, init
src/cli/args.ts            argument parser used by bin/cli.js
src/runtime/               plugin, useLLMContext composable, dev server route
bin/cli.js                 standalone CLI
analyzer/                  Python engine (scan → parse → graph → report)
analyzer/tests/            unittest suite + fixture Nuxt app
test/                      vitest: arg parsing, config, python bridge
```

## Notes and limits

- Python is required; the uv bootstrap needs network access the first time. Set
  `LLM_CONTEXT_PYTHON` (or `pythonPath`) for offline/CI use.
- The parser is heuristic, not a compiler: dynamic imports built from variables
  and components registered at runtime are not resolved.
- `watch`/`runOnBuild` are opt-in because they run Python during your dev loop.
- `AGENTS.md` is only written when the file does not exist, so an existing agent
  file is never clobbered.

MIT.
