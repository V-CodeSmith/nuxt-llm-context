import { addImportsDir, addPlugin, addServerHandler, createResolver, defineNuxtModule, useLogger } from '@nuxt/kit'
import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { cliPath } from './core'
import type { LLMContextModuleOptions } from './types'

export type { LLMContextModuleOptions }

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

    if (options.runOnBuild) {
      nuxt.hook('build:before', async () => {
        const { scanProject } = await import('./core')
        try {
          const { result } = await scanProject({
            ...options,
            root: rootDir,
            write: true,
            log: message => logger.info(message.replace(/^nuxt-llm-context:\s*/, '')),
          })
          logger.success(`wrote ${outputPath} (~${result.tokenEstimate} tokens)`)
        }
        catch (error) {
          logger.warn(`scan failed: ${(error as Error).message}`)
        }
      })
    }

    if (options.watch && nuxt.options.dev) {
      let timer: NodeJS.Timeout | undefined
      nuxt.hook('builder:watch', (_event, path) => {
        if (path.includes('llms.txt') || path.includes('node_modules') || path.includes('.nuxt')) return
        clearTimeout(timer)
        timer = setTimeout(async () => {
          try {
            const { scanProject } = await import('./core')
            const { result } = await scanProject({
              ...options,
              root: rootDir,
              write: true,
              log: () => {},
            })
            logger.success(`refreshed ${outputPath} (~${result.tokenEstimate} tokens)`)
          }
          catch (error) {
            logger.warn(`watch scan failed: ${(error as Error).message}`)
          }
        }, 1500)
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
