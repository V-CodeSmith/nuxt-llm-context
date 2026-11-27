#!/usr/bin/env node
/**
 * Python bootstrap.
 *
 * Finds a usable CPython (>= 3.9) for the analyzer. Order:
 *   1. LLM_CONTEXT_PYTHON / module `pythonPath` override (must be explicit)
 *   2. python3 / python / py -3 on PATH
 *   3. uv-managed interpreter (`uv python find`)
 *   4. installs uv (standalone installer, user dir, no admin) and then
 *      `uv python install` — only when --install is passed.
 *
 * The analyzer uses the standard library only, so nothing is pip-installed.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'

const MIN = [3, 9]

function run(cmd, args) {
  const res = spawnSync(cmd, args, { encoding: 'utf8', timeout: 120_000 })
  if (res.error || res.status !== 0) return null
  return `${res.stdout}${res.stderr}`.trim()
}

export function isUsableInterpreter(cmd) {
  const out = run(cmd, ['-c', 'import sys; print("%d.%d" % sys.version_info[:2])'])
  if (!out) return null
  const [major, minor] = out.trim().split('.').map(Number)
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return null
  if (major < MIN[0] || (major === MIN[0] && minor < MIN[1])) return null
  return out.trim()
}

function uvBinDir() {
  const home = homedir()
  return platform() === 'win32'
    ? join(home, '.local', 'bin')
    : join(process.env.XDG_BIN_HOME ?? join(home, '.local', 'bin'))
}

function findUv() {
  const candidates = ['uv', join(uvBinDir(), platform() === 'win32' ? 'uv.exe' : 'uv')]
  for (const cmd of candidates) {
    const out = run(cmd, ['--version'])
    if (out?.startsWith('uv ')) return cmd
  }
  return null
}

function installUv(log) {
  log?.('nuxt-llm-context: python not found, installing uv (user-local, no admin)')
  const res =
    platform() === 'win32'
      ? spawnSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-Command',
            'irm https://astral.sh/uv/install.ps1 | iex',
          ],
          { stdio: 'inherit', timeout: 300_000 },
        )
      : spawnSync('sh', ['-c', 'curl -LsSf https://astral.sh/uv/install.sh | sh'], {
          stdio: 'inherit',
          timeout: 300_000,
        })
  if (res.status !== 0) throw new Error('failed to install uv')
  return findUv()
}

/**
 * Resolve a python command string, or throw with an actionable message.
 * @param {{ pythonPath?: string, install?: boolean, log?: (m: string) => void }} opts
 */
export function resolvePython({ pythonPath, install = true, log } = {}) {
  if (pythonPath) {
    const version = isUsableInterpreter(pythonPath)
    if (!version) throw new Error(`pythonPath "${pythonPath}" is not a Python >= 3.9 interpreter`)
    return { cmd: pythonPath, version, source: 'override' }
  }

  for (const cmd of ['python3', 'python']) {
    const version = isUsableInterpreter(cmd)
    if (version) return { cmd, version, source: 'path' }
  }
  if (platform() === 'win32') {
    const out = run('py', ['-3', '-c', 'import sys; print(sys.executable)'])
    if (out && isUsableInterpreter(out)) return { cmd: out, version: isUsableInterpreter(out), source: 'py-launcher' }
  }

  let uv = findUv()
  if (!uv && install) uv = installUv(log)
  if (uv) {
    log?.('nuxt-llm-context: fetching a managed CPython via uv')
    run(uv, ['python', 'install'])
    const found = run(uv, ['python', 'find'])
    if (found && existsSync(found) && isUsableInterpreter(found)) {
      return { cmd: found, version: isUsableInterpreter(found), source: 'uv' }
    }
    // `uv run python` works even when `uv python find` printed nothing useful
    return { cmd: uv, args: ['run', '--quiet', 'python'], version: 'uv-managed', source: 'uv-run' }
  }

  throw new Error(
    'Python 3.9+ is required for the analyzer and could not be found.\n' +
      'Fix: install Python from https://www.python.org/downloads/ (or run `uv python install`), ' +
      'or point the module at an interpreter with `llmContext: { pythonPath: "/path/to/python" }`.',
  )
}

export function pythonInvocation(resolved, scriptArgs) {
  return { cmd: resolved.cmd, args: [...(resolved.args ?? []), ...scriptArgs] }
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}`) {
  try {
    const resolved = resolvePython({ pythonPath: process.env.LLM_CONTEXT_PYTHON })
    console.log(JSON.stringify(resolved))
  } catch (err) {
    console.error(String(err.message ?? err))
    process.exit(1)
  }
}

export { execFileSync }
