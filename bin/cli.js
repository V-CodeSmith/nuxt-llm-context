#!/usr/bin/env node
/**
 * Standalone CLI. Works without the Nuxt module being installed.
 *
 *   npx nuxt-llm-context scan
 *   npx nuxt-llm-context init
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import process from 'node:process'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')

const toUrl = file => pathToFileURL(file).href

async function loadCore() {
  const dist = join(ROOT, 'dist', 'core', 'index.mjs')
  if (!existsSync(dist)) {
    console.error(
      '\n  @yourscope/nuxt-llm-context is not built.\n'
      + '  Run `npm run build` in the package (or reinstall it from npm).\n',
    )
    process.exit(1)
  }
  return import(toUrl(dist))
}

function colors(enabled) {
  const wrap = code => text => (enabled ? `\x1B[${code}m${text}\x1B[0m` : String(text))
  return {
    bold: wrap('1'),
    dim: wrap('2'),
    red: wrap('31'),
    green: wrap('32'),
    yellow: wrap('33'),
    cyan: wrap('36'),
  }
}

function pkgVersion() {
  try {
    return JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
  }
  catch {
    return '0.0.0'
  }
}

function humanTokens(n) {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)
}

async function main() {
  const { parseArgs, ArgError, HELP } = await import(toUrl(join(ROOT, 'dist', 'cli', 'args.mjs')))
  const c = colors(process.stdout.isTTY && !process.env.NO_COLOR)

  let args
  try {
    args = parseArgs(process.argv.slice(2))
  }
  catch (error) {
    if (error instanceof ArgError) {
      console.error(`\n  ${c.red('error')} ${error.message}\n`)
      process.exit(1)
    }
    throw error
  }

  if (args.version) {
    console.log(pkgVersion())
    return
  }
  if (args.help || args.command === 'help') {
    console.log(HELP)
    return
  }

  const core = await loadCore()

  if (args.command === 'init') {
    const result = core.initProject(resolve(args.root), { force: args.force })
    if (!args.quiet) {
      for (const file of result.created) console.log(`  ${c.green('created')} ${file}`)
      for (const file of result.skipped) console.log(`  ${c.yellow('exists ')} ${file} ${c.dim('(use --force to overwrite)')}`)
      if (result.created.length) {
        console.log(`\n  Next: ${c.bold('npx nuxt-llm-context scan')}`)
        console.log(`  Docs: ${c.dim('edit llms.config.ts, then commit llms.txt')}\n`)
      }
    }
    return
  }

  // ---- scan ---------------------------------------------------------------
  const root = resolve(args.root)
  const log = args.quiet ? () => {} : message => console.error(`  ${c.dim(message)}`)

  const configFile = args.config
    ? await core.loadConfigAt(resolve(args.config))
    : await core.loadConfigFile(root)
  const nuxtOptions = await core.loadNuxtConfigOptions(root)
  const fileConfig = configFile?.config ?? {}

  const merged = {
    ...nuxtOptions,
    ...fileConfig,
    root,
    includePatterns: args.include.length ? args.include : (fileConfig.includePatterns ?? nuxtOptions?.includePatterns ?? []),
    excludePatterns: args.exclude.length ? args.exclude : (fileConfig.excludePatterns ?? nuxtOptions?.excludePatterns ?? []),
    outputPath: args.output ?? fileConfig.outputPath ?? nuxtOptions?.outputPath ?? 'llms.txt',
    pythonPath: args.python ?? fileConfig.pythonPath ?? nuxtOptions?.pythonPath,
    maxTokens: args.maxTokens ?? fileConfig.maxTokens ?? nuxtOptions?.maxTokens,
    maxCore: args.maxCore ?? fileConfig.maxCore ?? nuxtOptions?.maxCore,
    structure: args.noStructure ? false : (fileConfig.structure ?? nuxtOptions?.structure),
    routeList: args.noRoutes ? false : (fileConfig.routeList ?? nuxtOptions?.routeList),
    deadCode: args.noDeadCode ? false : (fileConfig.deadCode ?? nuxtOptions?.deadCode),
    shareUrl: args.shareUrl || fileConfig.shareUrl || nuxtOptions?.shareUrl,
    writeAgents: args.writeAgents || fileConfig.writeAgents || nuxtOptions?.writeAgents,
    failOnUnused: args.failOnUnused,
  }

  const started = Date.now()
  let outcome
  try {
    outcome = await core.scanProject({
      ...merged,
      write: args.write,
      log,
    })
  }
  catch (error) {
    const message = error?.message ?? String(error)
    if (args.json) {
      console.log(JSON.stringify({ ok: false, error: message }))
    }
    else {
      console.error(`\n  ${c.red('error')} ${message}\n`)
      if (/Python/i.test(message)) {
        console.error(`  ${c.dim('Tip: `npx nuxt-llm-context scan --python /path/to/python3` or install Python 3.9+.')}\n`)
      }
    }
    process.exit(1)
  }

  const { result } = outcome

  if (args.json) {
    console.log(JSON.stringify(result))
  }
  else if (args.stdout) {
    process.stdout.write(result.llmsTxt)
  }
  else if (!args.quiet) {
    const core_count = result.coreFiles.length
    console.log('')
    console.log(`  ${c.bold('nuxt-llm-context')} ${c.dim(`v${result.version}`)}`)
    console.log(`  ${c.dim('root')}      ${result.root}`)
    console.log(`  ${c.dim('files')}     ${result.stats.fileCount} analysed, ${result.stats.totalLines} lines`)
    console.log(`  ${c.dim('context')}   ${core_count} core, ${Object.keys(result.componentUsage).length} used, ${result.unusedFiles.length} unreferenced`)
    console.log(`  ${c.dim('tokens')}    ~${humanTokens(result.tokenEstimate)} for the whole file`)
    if (result.written.length) {
      console.log(`  ${c.green('written')}   ${result.written.join(', ')}`)
    }
    else {
      console.log(`  ${c.yellow('dry run')}   no file written`)
    }
    if (result.shareUrl) console.log(`  ${c.cyan('share')}     ${result.shareUrl}`)
    console.log(`  ${c.dim('done in')}   ${Date.now() - started}ms\n`)
  }

  if (result.ok === false) {
    console.error(`  ${c.red('error')} ${result.error ?? 'scan failed'}\n`)
    process.exit(2)
  }
}

main().catch((error) => {
  console.error(`\n  unexpected error: ${error?.stack ?? error}\n`)
  process.exit(1)
})
