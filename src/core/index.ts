import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { AnalyzerRequest, LLMContextConfigFile, ScanResult } from '../types'
import { runAnalyzer, resolvePython } from './python'

export { PythonNotFoundError, resolvePython, runAnalyzer } from './python'
export type { PythonResolution } from './python'
export { CONFIG_TEMPLATE, initProject, LLMIGNORE_TEMPLATE } from './init'
export type { InitResult } from './init'

/** `<pkg>/analyzer`, resolved from the compiled `dist/core` or from `src/core`. */
export function analyzerDir(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    resolve(here, '../../analyzer'),
    resolve(here, '../analyzer'),
    resolve(here, '../../../analyzer'),
  ]
  for (const dir of candidates) {
    if (existsSync(join(dir, 'main.py'))) return dir
  }
  throw new Error(`analyzer/ not found (looked in ${candidates.join(', ')})`)
}

/** `<pkg>/bin/cli.js`, used by the dev server route to reuse the CLI. */
export function cliPath(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    resolve(here, '../../bin/cli.js'),
    resolve(here, '../bin/cli.js'),
    resolve(here, '../../../bin/cli.js'),
  ]
  for (const file of candidates) {
    if (existsSync(file)) return file
  }
  throw new Error('bin/cli.js not found')
}

export interface ScanProjectOptions extends LLMContextConfigFile {
  root: string
  write?: boolean
  installPython?: boolean
  log?: (msg: string) => void
  signal?: AbortSignal
  failOnUnused?: boolean
  useLlmignore?: boolean
}

export interface ScanProjectOutcome {
  result: ScanResult
  python: string
  pythonVersion: string
}

/** Analyse a project and (optionally) write `llms.txt`. The single entry point. */
export async function scanProject(options: ScanProjectOptions): Promise<ScanProjectOutcome> {
  const {
    root,
    write = false,
    installPython = true,
    log = () => {},
    signal,
    failOnUnused,
    useLlmignore,
    ...config
  } = options

  const request: AnalyzerRequest = {
    root: resolve(root),
    include: config.includePatterns,
    exclude: config.excludePatterns,
    title: config.title,
    summary: config.summary,
    maxCore: config.maxCore,
    maxTokens: config.maxTokens,
    structure: config.structure,
    routeList: config.routeList,
    deadCode: config.deadCode,
    shareUrl: config.shareUrl,
    write,
    outputPath: config.outputPath ?? 'llms.txt',
    writeAgents: config.writeAgents,
    pythonPath: config.pythonPath,
    useLlmignore,
    failOnUnused,
  } as AnalyzerRequest

  const { data, python } = await runAnalyzer<ScanResult>({
    analyzerDir: analyzerDir(),
    request: request as unknown as Record<string, unknown>,
    pythonPath: config.pythonPath,
    install: installPython,
    cwd: resolve(root),
    log,
    signal,
  })

  return { result: data, python: python.cmd, pythonVersion: python.version }
}

/**
 * Import a TS/ESM file with jiti resolved from THIS package, not from the
 * user's project (where jiti is not installed).
 */
async function jitiImport(file: string): Promise<unknown> {
  const require = createRequire(import.meta.url)
  const { createJiti } = require('jiti') as typeof import('jiti')
  const jiti = createJiti(import.meta.url, { interopDefault: true })
  return jiti.import(file)
}

const CONFIG_FILES = ['llms.config.ts', 'llms.config.mts', 'llms.config.js', 'llms.config.mjs', 'llms.config.json']

export function findConfigFile(root: string): string | null {
  for (const name of CONFIG_FILES) {
    const file = join(root, name)
    if (existsSync(file)) return file
  }
  return null
}

/** Load one specific config file. */
export async function loadConfigAt(file: string): Promise<{ path: string, config: LLMContextConfigFile }> {
  if (!existsSync(file)) throw new Error(`config file not found: ${file}`)
  if (file.endsWith('.json')) {
    return { path: file, config: JSON.parse(readFileSync(file, 'utf8')) as LLMContextConfigFile }
  }
  const loaded = (await jitiImport(file)) as { default?: LLMContextConfigFile } & LLMContextConfigFile
  return { path: file, config: (loaded.default ?? loaded) as LLMContextConfigFile }
}

/** Load `llms.config.{ts,js,mjs,json}` through jiti (handles TS + ESM). */
export async function loadConfigFile(root: string): Promise<{ path: string, config: LLMContextConfigFile } | null> {
  const file = findConfigFile(root)
  if (!file) return null
  if (file.endsWith('.json')) {
    return { path: file, config: JSON.parse(readFileSync(file, 'utf8')) as LLMContextConfigFile }
  }
  const loaded = (await jitiImport(file)) as { default?: LLMContextConfigFile } & LLMContextConfigFile
  const config = (loaded.default ?? loaded) as LLMContextConfigFile
  return { path: file, config }
}

/** Read `llmContext` straight from nuxt.config when the module is installed. */
export async function loadNuxtConfigOptions(root: string): Promise<LLMContextConfigFile | null> {
  for (const name of ['nuxt.config.ts', 'nuxt.config.js', 'nuxt.config.mjs']) {
    const file = join(root, name)
    if (!existsSync(file)) continue
    try {
      const mod = (await jitiImport(file)) as { default?: Record<string, unknown> }
      const config = mod.default ?? (mod as Record<string, unknown>)
      const value = config.llmContext as LLMContextConfigFile | undefined
      return value ?? null
    }
    catch {
      return null
    }
  }
  return null
}

export function resolveOutputPath(root: string, outputPath: string): string {
  return isAbsolute(outputPath) ? outputPath : join(resolve(root), outputPath)
}

export { CONFIG_FILES }
