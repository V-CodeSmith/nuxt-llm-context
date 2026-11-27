export interface ScanArgs {
  command: 'scan' | 'help'
  root: string
  config?: string
  output?: string
  include: string[]
  exclude: string[]
  python?: string
  json: boolean
  stdout: boolean
  write: boolean
  writeAgents: boolean
  shareUrl: boolean
  maxTokens?: number
  maxCore?: number
  noStructure: boolean
  noRoutes: boolean
  noDeadCode: boolean
  failOnUnused: boolean
  force: boolean
  quiet: boolean
  help: boolean
  version: boolean
}

export interface InitArgs {
  command: 'init'
  root: string
  include: string[]
  exclude: string[]
  force: boolean
  json: boolean
  quiet: boolean
  help: boolean
  version: boolean
}

export type ParsedArgs = ScanArgs | InitArgs

export class ArgError extends Error {}

const VALUE_FLAGS = new Set([
  '--root',
  '--config',
  '--output',
  '-o',
  '--include',
  '--exclude',
  '--python',
  '--max-tokens',
  '--max-core',
])

function positiveInt(value: string, flag: string): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new ArgError(`${flag} expects a positive number, got "${value}"`)
  }
  return Math.floor(parsed)
}

/**
 * Parse `process.argv.slice(2)`.
 *
 * The first bare word may be a command (`scan`, `init`, `help`). A position that
 * is not a recognised command is an error rather than a silently ignored typo.
 */
export function parseArgs(argv: string[]): ParsedArgs {
  const command: 'scan' | 'init' | 'help' = (() => {
    const first = argv[0]
    if (first === 'init' || first === 'scan' || first === 'help') return first
    return 'scan'
  })()

  const base = {
    command,
    root: process.cwd(),
    force: false,
    json: false,
    quiet: false,
    help: false,
    version: false,
  }

  const scan: ScanArgs = {
    ...base,
    command: command === 'init' ? 'help' : command,
    include: [],
    exclude: [],
    stdout: false,
    write: true,
    writeAgents: false,
    shareUrl: false,
    noStructure: false,
    noRoutes: false,
    noDeadCode: false,
    failOnUnused: false,
  }
  const init: InitArgs = { ...base, command: 'init', include: [], exclude: [] }

  const args: ScanArgs | InitArgs = command === 'init' ? init : scan
  const isInit = command === 'init'
  // Only drop argv[0] when it really was a command word; `--help` and stray
  // flags must still be parsed.
  const firstWasCommand = argv[0] === 'init' || argv[0] === 'scan'
  const tokens = firstWasCommand ? argv.slice(1) : argv

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    let flag = token
    let inline: string | undefined
    if (token.startsWith('--') && token.includes('=')) {
      const split = token.indexOf('=')
      flag = token.slice(0, split)
      inline = token.slice(split + 1)
    }

    const takeValue = (): string => {
      if (inline !== undefined) return inline
      const next = tokens[++i]
      if (next === undefined) throw new ArgError(`${flag} requires a value`)
      return next
    }

    switch (flag) {
      case '--help':
      case '-h':
        args.help = true
        break
      case '--version':
      case '-v':
        args.version = true
        break
      case '--root':
        args.root = takeValue()
        break
      case '--config':
        if (isInit) throw new ArgError('--config is only valid for `scan`')
        ;(args as ScanArgs).config = takeValue()
        break
      case '--output':
      case '-o':
        if (isInit) throw new ArgError(`${flag} is only valid for \`scan\``)
        ;(args as ScanArgs).output = takeValue()
        break
      case '--include':
        args.include.push(takeValue())
        break
      case '--exclude':
        args.exclude.push(takeValue())
        break
      case '--python':
        if (isInit) throw new ArgError('--python is only valid for `scan`')
        ;(args as ScanArgs).python = takeValue()
        break
      case '--max-tokens':
        if (isInit) throw new ArgError('--max-tokens is only valid for `scan`')
        ;(args as ScanArgs).maxTokens = positiveInt(takeValue(), flag)
        break
      case '--max-core':
        if (isInit) throw new ArgError('--max-core is only valid for `scan`')
        ;(args as ScanArgs).maxCore = positiveInt(takeValue(), flag)
        break
      case '--json':
        args.json = true
        break
      case '--stdout':
        if (isInit) throw new ArgError('--stdout is only valid for `scan`')
        ;(args as ScanArgs).stdout = true
        ;(args as ScanArgs).write = false
        break
      case '--write':
        if (!isInit) (args as ScanArgs).write = true
        break
      case '--no-write':
        if (!isInit) (args as ScanArgs).write = false
        break
      case '--write-agents':
        if (!isInit) (args as ScanArgs).writeAgents = true
        break
      case '--share-url':
        if (!isInit) (args as ScanArgs).shareUrl = true
        break
      case '--no-structure':
        if (!isInit) (args as ScanArgs).noStructure = true
        break
      case '--no-routes':
        if (!isInit) (args as ScanArgs).noRoutes = true
        break
      case '--no-dead-code':
        if (!isInit) (args as ScanArgs).noDeadCode = true
        break
      case '--fail-on-unused':
        if (!isInit) (args as ScanArgs).failOnUnused = true
        break
      case '--force':
        args.force = true
        break
      case '--quiet':
      case '-q':
        args.quiet = true
        break
      default:
        if (VALUE_FLAGS.has(flag)) throw new ArgError(`${flag} requires a value`)
        if (flag.startsWith('-')) throw new ArgError(`unknown option "${token}" (run \`nuxt-llm-context --help\`)`)
        throw new ArgError(`unexpected argument "${token}" (run \`nuxt-llm-context --help\`)`)
    }
  }

  return args
}

export const HELP = `
  nuxt-llm-context — compressed llms.txt repo map for Nuxt projects

  Usage
    $ npx nuxt-llm-context [scan] [options]
    $ npx nuxt-llm-context init [--force]

  Commands
    scan              Analyse the project and write llms.txt (default)
    init              Create llms.config.ts and .llmignore
    help              Show this help

  Options
    --root <dir>          Project root (default: current directory)
    --config <file>       Config file (default: llms.config.{ts,js,mjs,json})
    --output, -o <file>   Output path (default: llms.txt)
    --include <glob>      Analyse only matching files (repeatable)
    --exclude <glob>      Skip matching files (repeatable, "!" re-includes)
    --python <path>       CPython >= 3.9 to use for the analyzer
    --max-tokens <n>      Soft token ceiling for the output (default: 1200)
    --max-core <n>        Files in the "Core files" section (default: 20)
    --write-agents        Also write AGENTS.md when it does not exist yet
    --share-url           Print a playground link with the compressed output
    --no-structure        Omit the directory tree section
    --no-routes           Omit the route table
    --no-dead-code        Omit the unreferenced-files report
    --fail-on-unused      Exit 2 when unreferenced components are found (CI)
    --stdout              Print the file instead of writing it
    --no-write            Analyse only
    --json                Print the full JSON payload
    --quiet, -q           Only print errors
    --version, -v         Print the version
    --help, -h            Show this help

  The analyzer needs Python >= 3.9. If it is missing, a private interpreter is
  fetched via uv (user-local, no admin rights) on first run.

  Examples
    $ npx nuxt-llm-context scan
    $ npx nuxt-llm-context scan --exclude legacy/ --share-url
    $ npx nuxt-llm-context init
`
