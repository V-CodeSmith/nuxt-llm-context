import { execFile } from 'node:child_process'
import process from 'node:process'
import { promisify } from 'node:util'
// Handlers registered by a module are not auto-imported by Nitro, so the
// Nuxt/Nitro helpers come from the explicit virtual module.
import { defineEventHandler, getQuery, setHeader, setResponseStatus, useRuntimeConfig } from '#imports'
import type { ScanResult } from '../../types'

const exec = promisify(execFile)

interface ModuleRuntimeConfig {
  root: string
  outputPath: string
  includePatterns: string[]
  excludePatterns: string[]
  pythonPath?: string
  cliPath?: string
  maxTokens?: number
  maxCore?: number
  shareUrl?: boolean
  writeAgents?: boolean
}

/**
 * Dev-only scan endpoint. Delegates to the CLI so the module, the playground
 * and `npx nuxt-llm-context scan` all run one implementation.
 *
 * Local development endpoint: returns a JSON body, or 422 with `{ ok: false }`.
 */
export default defineEventHandler(async (event): Promise<ScanResult | { ok: false, error: string }> => {
  const config = useRuntimeConfig(event)
  const options = config.llmContext as unknown as ModuleRuntimeConfig
  const query = getQuery(event)

  setHeader(event, 'cache-control', 'no-store')

  if (!options?.root) {
    setResponseStatus(event, 500)
    return { ok: false, error: 'nuxt-llm-context runtime config is missing; restart `nuxt dev`' }
  }
  if (!options.cliPath) {
    setResponseStatus(event, 500)
    return { ok: false, error: 'CLI entry point not found; reinstall @yourscope/nuxt-llm-context' }
  }

  const args = ['scan', '--json', '--quiet', '--root', options.root]
  args.push(query.write === '1' || query.write === 'true' ? '--write' : '--no-write')

  if (options.pythonPath) args.push('--python', options.pythonPath)
  if (options.outputPath) args.push('--output', options.outputPath)
  if (options.maxTokens) args.push('--max-tokens', String(options.maxTokens))
  if (options.maxCore) args.push('--max-core', String(options.maxCore))
  if (options.shareUrl) args.push('--share-url')
  if (options.writeAgents) args.push('--write-agents')
  for (const pattern of options.includePatterns ?? []) args.push('--include', pattern)
  for (const pattern of options.excludePatterns ?? []) args.push('--exclude', pattern)

  try {
    const { stdout } = await exec(process.execPath, [options.cliPath, ...args], {
      cwd: options.root,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
    })
    setResponseStatus(event, 200)
    return JSON.parse(stdout.trim()) as ScanResult
  }
  catch (error) {
    const err = error as { stdout?: string, stderr?: string, message: string }
    const stdout = err.stdout?.trim()
    const start = stdout?.indexOf('{') ?? -1
    if (stdout && start >= 0) {
      setResponseStatus(event, 422)
      return JSON.parse(stdout.slice(start)) as { ok: false, error: string }
    }
    setResponseStatus(event, 500)
    return { ok: false, error: err.stderr?.slice(-2000) || err.message }
  }
})
