/** Public types shared by the module, the CLI and the runtime composable. */

export interface LLMContextModuleOptions {
  /** Where the generated file is written, relative to the Nuxt root. */
  outputPath: string
  /** Only these globs may enter the analysis. Empty = all supported sources. */
  includePatterns: string[]
  /** Globs removed from the analysis (negations with `!` re-include). */
  excludePatterns: string[]
  /** Explicit CPython >= 3.9 binary. Defaults to PATH, then a uv-managed one. */
  pythonPath?: string
  /** Master switch: nothing is registered when false. */
  enabled: boolean
  /** Register the dev-only `/__llm-context/scan` server route. */
  devRoute: boolean
  /** Also write an AGENTS.md next to the output file (never overwrites). */
  writeAgents: boolean
  /** Soft token ceiling for the generated file. */
  maxTokens: number
  /** Maximum number of files in the "core" section. */
  maxCore: number
  /** Include the compressed directory tree section. */
  structure: boolean
  /** Include the route table. */
  routeList: boolean
  /** Report files nothing references. */
  deadCode: boolean
  /** Add a deflate+base64 URL of the output for the playground. */
  shareUrl: boolean
  /** Generate a scan at build time (writes the file during `nuxt build`). */
  runOnBuild: boolean
  /** Regenerate automatically while `nuxt dev` is running (debounced). */
  watch: boolean
}

export interface AnalyzedFile {
  path: string
  lines: number
  tokens: number
  kind: 'core' | 'supporting' | 'ignorable'
  role: string
  importedBy: string[]
  score: number
}

export interface AnalysisStats {
  fileCount: number
  totalLines: number
  tailwind: boolean
  moduleCount: number
  apiRoutes: number
  locales: string[]
  components: number
  composables: number
  typescript: boolean
  hasI18n: boolean
}

export interface ScanResult {
  ok: boolean
  error?: string
  root: string
  coreFiles: string[]
  componentUsage: Record<string, string[]>
  unusedFiles: string[]
  treeSummary: string
  llmsTxt: string
  tokenEstimate: number
  stats: AnalysisStats
  files: AnalyzedFile[]
  routes: string[]
  deadCode: string[]
  ignored: string[]
  written: string[]
  durationMs: number
  version: string
  shareUrl?: string
}

export interface AnalyzerRequest {
  root: string
  include?: string[]
  exclude?: string[]
  title?: string
  summary?: string
  maxCore?: number
  maxTokens?: number
  structure?: boolean
  routeList?: boolean
  deadCode?: boolean
  shareUrl?: boolean
  write?: boolean
  outputPath?: string
  writeAgents?: boolean
  useLlmignore?: boolean
  failOnUnused?: boolean
}

/** Shape of the user config file created by `nuxt-llm-context init`. */
export interface LLMContextConfigFile {
  root?: string
  outputPath?: string
  includePatterns?: string[]
  excludePatterns?: string[]
  pythonPath?: string
  maxTokens?: number
  maxCore?: number
  structure?: boolean
  routeList?: boolean
  deadCode?: boolean
  shareUrl?: boolean
  writeAgents?: boolean
  title?: string
  summary?: string
}
