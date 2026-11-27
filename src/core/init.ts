import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const CONFIG_TEMPLATE = `import type { LLMContextConfigFile } from '@yourscope/nuxt-llm-context'

/**
 * Config for \`npx nuxt-llm-context scan\`.
 * When you use the Nuxt module, put the same values under \`llmContext\` in nuxt.config.
 */
export default {
  // Where the generated context file goes.
  outputPath: 'llms.txt',

  // Only analyse these (omit for every .vue/.ts/.js file).
  includePatterns: [],

  // Never analyse these. Build output and node_modules are always ignored.
  excludePatterns: [
    'legacy/',
    '**/*.stories.{ts,js,vue}',
  ],

  // Soft token ceiling. Sections are trimmed until it fits.
  maxTokens: 1200,

  // Files listed before anything else.
  maxCore: 20,

  // Optional extras.
  structure: true,
  routeList: true,
  deadCode: true,
  writeAgents: false,
} satisfies LLMContextConfigFile
`

export const LLMIGNORE_TEMPLATE = `# Paths the analyzer must never read (gitignore syntax).
# node_modules, .nuxt, .output, test files and binaries are ignored already.
legacy/
docs/archive/
`

export interface InitResult {
  created: string[]
  skipped: string[]
}

/** Create `llms.config.ts` (+ `.llmignore`) without clobbering existing files. */
export function initProject(root: string, options: { force?: boolean } = {}): InitResult {
  const created: string[] = []
  const skipped: string[] = []

  const configPath = join(root, 'llms.config.ts')
  if (existsSync(configPath) && !options.force) {
    skipped.push(configPath)
  }
  else {
    writeFileSync(configPath, CONFIG_TEMPLATE, 'utf8')
    created.push(configPath)
  }

  const ignorePath = join(root, '.llmignore')
  if (existsSync(ignorePath) && !options.force) {
    skipped.push(ignorePath)
  }
  else {
    writeFileSync(ignorePath, LLMIGNORE_TEMPLATE, 'utf8')
    created.push(ignorePath)
  }

  return { created, skipped }
}
