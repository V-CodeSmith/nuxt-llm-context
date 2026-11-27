import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { analyzerDir, cliPath, findConfigFile, loadConfigAt, resolveOutputPath, scanProject } from '../src/core'
import { initProject } from '../src/core/init'

const FIXTURE = join(import.meta.dirname, '../analyzer/tests/fixtures/nuxt-app')
const tmpDirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'llm-ctx-'))
  tmpDirs.push(dir)
  return dir
}

afterAll(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true })
})

describe('paths', () => {
  it('finds the analyzer and the CLI from the source tree', () => {
    expect(analyzerDir()).toMatch(/analyzer$/)
    expect(cliPath()).toMatch(/bin[\\/]cli\.js$/)
  })

  it('resolves relative output paths against the project root', () => {
    expect(resolveOutputPath('/project', 'llms.txt')).toMatch(/project[\\/]llms\.txt$/)
  })
})

describe('init', () => {
  it('writes config + llmignore and never clobbers without --force', () => {
    const dir = tempDir()
    const first = initProject(dir)
    expect(first.created).toHaveLength(2)
    expect(findConfigFile(dir)).toMatch(/llms\.config\.ts$/)

    const second = initProject(dir)
    expect(second.created).toHaveLength(0)
    expect(second.skipped).toHaveLength(2)

    writeFileSync(join(dir, 'llms.config.ts'), 'export default { maxTokens: 999 }', 'utf8')
    const forced = initProject(dir, { force: true })
    expect(forced.created).toHaveLength(2)
    expect(readFileSync(join(dir, 'llms.config.ts'), 'utf8')).toContain('maxTokens: 1200')
  })
})

describe('config loading', () => {
  it('loads a TS config through jiti', async () => {
    const dir = tempDir()
    const file = join(dir, 'llms.config.ts')
    writeFileSync(file, 'export default { maxTokens: 640, excludePatterns: ["legacy/"] }', 'utf8')
    const loaded = await loadConfigAt(file)
    expect(loaded.config.maxTokens).toBe(640)
    expect(loaded.config.excludePatterns).toEqual(['legacy/'])
  })

  it('throws for a missing config file', async () => {
    await expect(loadConfigAt(join(tempDir(), 'nope.ts'))).rejects.toThrow(/not found/)
  })
})

describe('scanProject (python bridge)', () => {
  it('returns the documented JSON shape without writing', async () => {
    const outcome = await scanProject({ root: FIXTURE, write: false })
    expect(outcome.result.ok).toBe(true)
    expect(outcome.result.coreFiles).toContain('pages/index.vue')
    expect(outcome.result.componentUsage['components/AppHeader.vue']).toContain('pages/index.vue')
    expect(outcome.result.unusedFiles).toContain('components/OldButton.vue')
    expect(outcome.result.treeSummary).toContain('components/')
    expect(outcome.result.llmsTxt.startsWith('# fixture-nuxt-app')).toBe(true)
    expect(outcome.result.written).toEqual([])
    expect(outcome.pythonVersion).toMatch(/^\d+\.\d+/)
  }, 120_000)

  it('writes llms.txt when asked', async () => {
    const dir = tempDir()
    const out = join(dir, 'llms.txt')
    const outcome = await scanProject({ root: FIXTURE, outputPath: out, write: true })
    expect(outcome.result.written).toEqual([out])
    expect(readFileSync(out, 'utf8')).toContain('## Core files')
  }, 120_000)
})
