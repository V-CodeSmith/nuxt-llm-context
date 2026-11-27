<script setup lang="ts">
import { useContextStore } from '../stores/context'

const store = useContextStore()
const activeTab = ref<'core' | 'usage' | 'unused' | 'preview'>('core')

const tabs = computed(() => [
  { id: 'core' as const, label: 'Core', count: store.coreCount },
  { id: 'usage' as const, label: 'Usage', count: store.usageCount },
  { id: 'unused' as const, label: 'Unreferenced', count: store.unusedCount },
  { id: 'preview' as const, label: 'Preview', count: 0 },
])

const fileByPath = computed(() => {
  const map = new Map<string, { lines: number, role: string, tokens: number }>()
  for (const file of store.result?.files ?? []) map.set(file.path, file)
  return map
})

function meta(path: string) {
  const file = fileByPath.value.get(path)
  if (!file) return ''
  return `${file.lines}L · ${file.role}`
}
</script>

<template>
  <main class="shell">
    <header class="masthead">
      <div class="brand">
        <span class="dot" />
        <div>
          <h1>nuxt-llm-context</h1>
          <p class="tagline">
            A compressed repo map your coding assistant reads before touching a file.
          </p>
        </div>
      </div>

      <div class="actions">
        <button class="btn ghost" :disabled="store.status === 'scanning'" @click="store.scan()">
          {{ store.status === 'scanning' ? 'Scanning…' : 'Rescan' }}
        </button>
        <button class="btn ghost" :disabled="!store.result" @click="store.copy()">
          {{ store.copied ? 'Copied' : 'Copy llms.txt' }}
        </button>
        <button class="btn primary" :disabled="!store.result" @click="store.scan(true)">
          {{ store.writing ? 'Written' : 'Write file' }}
        </button>
      </div>
    </header>

    <section v-if="store.error" class="banner error">
      <strong>Scan failed.</strong>
      <span>{{ store.error }}</span>
    </section>

    <section v-if="store.status === 'scanning' && !store.result" class="banner">
      Analysing with Python, resolving the import graph…
    </section>

    <template v-if="store.result">
      <section class="stats">
        <article class="stat">
          <span class="stat-label">Context file</span>
          <strong class="stat-value">{{ store.tokenCount }}</strong>
          <span class="stat-note">tokens</span>
        </article>
        <article class="stat">
          <span class="stat-label">Reading everything</span>
          <strong class="stat-value">{{ store.naiveTokens }}</strong>
          <span class="stat-note">tokens</span>
        </article>
        <article class="stat accent">
          <span class="stat-label">Saved</span>
          <strong class="stat-value">{{ store.savings }}%</strong>
          <span class="stat-note">per prompt</span>
        </article>
        <article class="stat">
          <span class="stat-label">Core files</span>
          <strong class="stat-value">{{ store.coreCount }}</strong>
          <span class="stat-note">{{ store.result.stats.fileCount }} analysed</span>
        </article>
        <article class="stat">
          <span class="stat-label">Unreferenced</span>
          <strong class="stat-value">{{ store.unusedCount }}</strong>
          <span class="stat-note">safe to delete?</span>
        </article>
      </section>

      <section class="panel">
        <nav class="tabs">
          <button
            v-for="tab in tabs"
            :key="tab.id"
            class="tab"
            :class="{ active: activeTab === tab.id }"
            @click="activeTab = tab.id"
          >
            {{ tab.label }}
            <span v-if="tab.count" class="pill">{{ tab.count }}</span>
          </button>
        </nav>

        <div v-if="activeTab === 'core'" class="list">
          <div v-for="file in store.result.coreFiles" :key="file" class="row">
            <code class="path">{{ file }}</code>
            <span class="muted">{{ meta(file) }}</span>
          </div>
        </div>

        <div v-else-if="activeTab === 'usage'" class="list">
          <div v-for="(users, component) in store.result.componentUsage" :key="component" class="row wrap">
            <code class="path">{{ component }}</code>
            <span class="chips">
              <span v-for="user in users" :key="user" class="chip">{{ user }}</span>
            </span>
          </div>
          <p v-if="!store.usageCount" class="empty">No auto-imported components detected.</p>
        </div>

        <div v-else-if="activeTab === 'unused'" class="list">
          <div v-for="file in store.result.unusedFiles" :key="file" class="row dead">
            <code class="path">{{ file }}</code>
            <span class="muted">no importer, no template usage</span>
          </div>
          <p v-if="!store.unusedCount" class="empty">Nothing unreferenced. Clean project.</p>
        </div>

        <pre v-else class="preview">{{ store.result.llmsTxt }}</pre>
      </section>

      <section class="panel meta-panel">
        <div class="meta-grid">
          <div>
            <h2>Routes</h2>
            <ul class="plain">
              <li v-for="route in store.result.routes" :key="route"><code>{{ route }}</code></li>
              <li v-if="!store.result.routes.length" class="muted">none</li>
            </ul>
          </div>
          <div>
            <h2>Tree summary</h2>
            <pre class="tree">{{ store.result.treeSummary }}</pre>
          </div>
          <div>
            <h2>Run</h2>
            <ul class="plain">
              <li><code>npx nuxt-llm-context scan</code></li>
              <li><code>npx nuxt-llm-context init</code></li>
              <li><code>GET /__llm-context/scan</code></li>
            </ul>
            <p class="muted small">
              {{ store.result.durationMs }}ms · analyzer v{{ store.result.version }}
            </p>
          </div>
        </div>
      </section>
    </template>
  </main>
</template>

<style>
:root {
  --bg: #0b0d10;
  --panel: #12151a;
  --panel-2: #171b21;
  --line: #23282f;
  --text: #e6e9ee;
  --muted: #8b949e;
  --accent: #4ade80;
  --accent-dim: #1f7a45;
  --danger: #f87171;
}

* { box-sizing: border-box; }

body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  -webkit-font-smoothing: antialiased;
}

code, pre, .path {
  font-family: 'JetBrains Mono', 'SF Mono', Menlo, Consolas, monospace;
}

.shell {
  max-width: 1100px;
  margin: 0 auto;
  padding: 40px 24px 80px;
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.masthead {
  display: flex;
  flex-wrap: wrap;
  gap: 18px;
  align-items: flex-start;
  justify-content: space-between;
}

.brand { display: flex; gap: 14px; align-items: flex-start; }

.dot {
  width: 10px;
  height: 10px;
  margin-top: 11px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 14px var(--accent);
}

h1 {
  font-size: 22px;
  margin: 0 0 4px;
  letter-spacing: -0.02em;
}

.tagline { margin: 0; color: var(--muted); font-size: 13.5px; max-width: 46ch; }

.actions { display: flex; gap: 8px; flex-wrap: wrap; }

.btn {
  border: 1px solid var(--line);
  background: var(--panel-2);
  color: var(--text);
  padding: 9px 14px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
  transition: border-color .15s ease, background .15s ease, transform .1s ease;
}

.btn:hover:not(:disabled) { border-color: #39414b; }
.btn:active:not(:disabled) { transform: translateY(1px); }
.btn:disabled { opacity: .45; cursor: not-allowed; }

.btn.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #06210f;
  font-weight: 600;
}

.banner {
  border: 1px solid var(--line);
  background: var(--panel);
  border-radius: 10px;
  padding: 14px 16px;
  font-size: 13.5px;
  color: var(--muted);
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}

.banner.error { border-color: #5c2626; color: #fca5a5; background: #1b1113; }

.stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 12px;
}

.stat {
  border: 1px solid var(--line);
  background: var(--panel);
  border-radius: 10px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.stat.accent { border-color: var(--accent-dim); }
.stat.accent .stat-value { color: var(--accent); }

.stat-label { font-size: 11.5px; text-transform: uppercase; letter-spacing: .07em; color: var(--muted); }
.stat-value { font-size: 26px; font-weight: 650; letter-spacing: -0.02em; }
.stat-note { font-size: 12px; color: var(--muted); }

.panel {
  border: 1px solid var(--line);
  background: var(--panel);
  border-radius: 12px;
  overflow: hidden;
}

.tabs { display: flex; gap: 4px; padding: 8px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }

.tab {
  border: 0;
  background: transparent;
  color: var(--muted);
  padding: 8px 12px;
  border-radius: 7px;
  font-size: 13px;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 7px;
}

.tab:hover { color: var(--text); background: var(--panel-2); }
.tab.active { color: var(--text); background: var(--panel-2); }

.pill {
  font-size: 11px;
  background: #23282f;
  color: var(--muted);
  padding: 1px 7px;
  border-radius: 999px;
}

.list { display: flex; flex-direction: column; }

.row {
  display: flex;
  gap: 16px;
  align-items: baseline;
  justify-content: space-between;
  padding: 11px 16px;
  border-bottom: 1px solid #1b1f25;
  font-size: 13px;
}

.row:last-child { border-bottom: 0; }
.row.wrap { flex-wrap: wrap; }
.row.dead .path { color: var(--danger); }

.path { color: var(--text); font-size: 12.5px; word-break: break-all; }
.muted { color: var(--muted); }
.small { font-size: 12px; }

.chips { display: flex; gap: 6px; flex-wrap: wrap; }

.chip {
  font-family: 'JetBrains Mono', monospace;
  font-size: 11.5px;
  background: var(--panel-2);
  border: 1px solid var(--line);
  padding: 2px 7px;
  border-radius: 6px;
  color: var(--muted);
}

.empty { padding: 24px 16px; color: var(--muted); font-size: 13px; margin: 0; }

.preview {
  margin: 0;
  padding: 18px;
  max-height: 520px;
  overflow: auto;
  font-size: 12.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  color: #cfd6df;
}

.meta-panel { padding: 18px 20px; }

.meta-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 24px;
}

.meta-grid h2 {
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: .08em;
  color: var(--muted);
  margin: 0 0 10px;
}

.plain { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 7px; font-size: 12.5px; }
.plain code { color: #cfd6df; }

.tree {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: #9aa4b0;
  max-height: 260px;
  overflow: auto;
  white-space: pre;
}

@media (max-width: 640px) {
  .shell { padding: 24px 16px 60px; }
  .stat-value { font-size: 22px; }
}
</style>
