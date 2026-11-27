import { addImportsDir, addPlugin, addServerHandler, createResolver, defineNuxtModule, useLogger } from '@nuxt/kit'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { cliPath } from './core'
import type { LLMContextModuleOptions } from './types'

export type { AnalyzedFile, AnalysisStats, LLMContextConfigFile, LLMContextModuleOptions, ScanResult } from './types'

export default defineNuxtModule<LLMContextModuleOptions>({
  meta: {
    name: '@yourscope/nuxt-llm-context',
    configKey: 'llmContext',
    compatibility: {
      nuxt: '^3.13.0 || ^4.0.0',
    },
  },
  defaults: {
    outputPath: 'llms.txt',
    includePatterns: [],
    excludePatterns: [],
    enabled: true,
    devRoute: true,
    writeAgents: false,
    maxTokens: 1200,
    maxCore: 20,
    structure: true,
    routeList: true,
    deadCode: true,
    shareUrl: false,
    runOnBuild: false,
    watch: false,
  },
  setup(options, nuxt) {
    if (!options.enabled) return

    const logger = useLogger('nuxt-llm-context')
    const resolver = createResolver(import.meta.url)
    const rootDir = nuxt.options.rootDir
    const outputPath = options.outputPath || 'llms.txt'

    // The dev route and the runtime composable both go through the CLI so there
    // is exactly one code path, whether the module or `npx` triggered the scan.
    nuxt.options.runtimeConfig.llmContext = {
      root: rootDir,
      outputPath,
      includePatterns: options.includePatterns,
      excludePatterns: options.excludePatterns,
      pythonPath: options.pythonPath ?? '',
      cliPath: safeCliPath(),
      maxTokens: options.maxTokens,
      maxCore: options.maxCore,
      shareUrl: options.shareUrl,
      writeAgents: options.writeAgents,
    }
    nuxt.options.runtimeConfig.public.llmContext = {
      enabled: true,
      outputPath,
    }

    const relativeOutput = relative(rootDir, resolve(rootDir, outputPath)) || outputPath
    if (!existsSync(resolve(rootDir, outputPath))) {
      logger.info(
        `no \`${relativeOutput}\` yet — run \`npx nuxt-llm-context scan\` or scan from \`/__llm-context\` in dev`,
      )
    }

    // `useLLMContext()` is auto-imported, `$llmContext` comes from the plugin.
    addImportsDir(resolver.resolve('./runtime/composables'))
    addPlugin(resolver.resolve('./runtime/plugin'))

    if (options.devRoute && nuxt.options.dev) {
      addServerHandler({
        route: '/__llm-context/scan',
        handler: resolver.resolve('./runtime/server/scan'),
        method: 'get',
      })
      logger.info(`dev scan endpoint: /__llm-context/scan`)
    }

    // Hooks run through the CLI subprocess, not in-process: the analyzer needs
    // a child process, and a spawned CLI behaves identically to `npx`.
    const scanViaCli = async (reason: string) => {
      const cli = safeCliPath()
      if (!cli) {
        logger.warn(`${reason}: CLI entry point not found; reinstall the package`)
        return
      }
      try {
        const { stdout } = await runCli(cli, rootDir, outputPath, options)
        const result = JSON.parse(stdout.trim()) as { tokenEstimate?: number, error?: string }
        if (result.error) {
          logger.warn(`${reason}: ${result.error}`)
          return
        }
        logger.success(`${reason}: ${outputPath} (~${result.tokenEstimate} tokens)`)
      }
      catch (error) {
        logger.warn(`${reason}: ${(error as Error).message.split('\n')[0]}`)
      }
    }

    if (options.runOnBuild) {
      nuxt.hook('build:before', () => scanViaCli('llms.txt generated'))
    }

    if (options.watch && nuxt.options.dev) {
      let timer: NodeJS.Timeout | undefined
      nuxt.hook('builder:watch', (_event, path) => {
        const normalized = path.replace(/\\/g, '/')
        if (
          normalized.endsWith(outputPath)
          || normalized.includes('node_modules')
          || normalized.includes('.nuxt')
          || normalized.startsWith('dist/')
        ) {
          return
        }
        clearTimeout(timer)
        timer = setTimeout(() => void scanViaCli('llms.txt refreshed'), 1500)
      })
    }
  },
})

function safeCliPath(): string {
  try {
    return cliPath()
  }
  catch {
    return ''
  }
}

/** Run `nuxt-llm-context scan` in a child process and return its JSON stdout. */
function runCli(
  cli: string,
  root: string,
  outputPath: string,
  options: { includePatterns: string[], excludePatterns: string[], pythonPath?: string, maxTokens: number },
): Promise<{ stdout: string }> {
  const args = ['scan', '--json', '--quiet', '--root', root, '--output', outputPath, '--write']
  if (options.pythonPath) args.push('--python', options.pythonPath)
  args.push('--max-tokens', String(options.maxTokens))
  for (const pattern of options.includePatterns ?? []) args.push('--include', pattern)
  for (const pattern of options.excludePatterns ?? []) args.push('--exclude', pattern)

  return new Promise((resolve, reject) => {
    execFile(process.execPath, [cli, ...args], { cwd: root, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      if (error && !stdout) {
        reject(new Error(stderr?.trim() || error.message))
        return
      }
      resolve({ stdout })
    })
  })
}
