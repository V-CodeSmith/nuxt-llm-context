import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

export interface PythonResolution {
  cmd: string
  args: string[]
  version: string
  source: 'override' | 'path' | 'py-launcher' | 'uv' | 'uv-run'
}

export class PythonNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PythonNotFoundError'
  }
}

const MIN: [number, number] = [3, 9]

function tryExec(cmd: string, args: string[]): string | null {
  const res = spawnSync(cmd, args, { encoding: 'utf8', timeout: 60_000 })
  if (res.error || res.status !== 0) return null
  return `${res.stdout ?? ''}${res.stderr ?? ''}`.trim()
}

function usable(cmd: string, preArgs: string[] = []): string | null {
  const out = tryExec(cmd, [...preArgs, '-c', 'import sys; print("%d.%d" % sys.version_info[:2])'])
  if (!out) return null
  const match = out.match(/(\d+)\.(\d+)/)
  if (!match) return null
  const major = Number(match[1])
  const minor = Number(match[2])
  if (major < MIN[0] || (major === MIN[0] && minor < MIN[1])) return null
  return `${major}.${minor}`
}

function uvDir(): string {
  if (platform() === 'win32') return join(homedir(), '.local', 'bin')
  return process.env.XDG_BIN_HOME || join(homedir(), '.local', 'bin')
}

function findUv(): string | null {
  const exe = platform() === 'win32' ? 'uv.exe' : 'uv'
  for (const cmd of ['uv', join(uvDir(), exe)]) {
    const out = tryExec(cmd, ['--version'])
    if (out && out.startsWith('uv ')) return cmd
  }
  return null
}

function installUv(): string | null {
  const res
    = platform() === 'win32'
      ? spawnSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', 'irm https://astral.sh/uv/install.ps1 | iex'],
        { stdio: 'inherit', timeout: 300_000 },
      )
      : spawnSync('sh', ['-c', 'curl -LsSf https://astral.sh/uv/install.sh | sh'], {
        stdio: 'inherit',
        timeout: 300_000,
      })
  if (res.status !== 0) return null
  return findUv()
}

/**
 * Find a CPython >= 3.9, installing a private one through uv when absent.
 * The analyzer only needs the standard library, so nothing is pip-installed.
 */
export function resolvePython(options: { pythonPath?: string, install?: boolean, log?: (msg: string) => void } = {}): PythonResolution {
  const { pythonPath, install = true, log = () => {} } = options

  if (pythonPath) {
    const version = usable(pythonPath)
    if (!version) {
      throw new PythonNotFoundError(`pythonPath "${pythonPath}" is not a CPython >= 3.9 interpreter`)
    }
    return { cmd: pythonPath, args: [], version, source: 'override' }
  }

  for (const cmd of ['python3', 'python']) {
    const version = usable(cmd)
    if (version) return { cmd, args: [], version, source: 'path' }
  }

  if (platform() === 'win32') {
    const exe = tryExec('py', ['-3', '-c', 'import sys; print(sys.executable)'])
    if (exe && existsSync(exe)) {
      const version = usable(exe)
      if (version) return { cmd: exe, args: [], version, source: 'py-launcher' }
    }
  }

  let uv = findUv()
  if (!uv && install) {
    log('python not found — installing uv locally (no admin required)')
    uv = installUv()
  }
  if (uv) {
    log('fetching a managed CPython via uv')
    tryExec(uv, ['python', 'install'])
    const found = tryExec(uv, ['python', 'find'])
    if (found && existsSync(found)) {
      const version = usable(found)
      if (version) return { cmd: found, args: [], version, source: 'uv' }
    }
    return { cmd: uv, args: ['run', '--quiet', 'python'], version: 'uv-managed', source: 'uv-run' }
  }

  throw new PythonNotFoundError(
    'Python 3.9+ is required for the analyzer and could not be found.\n'
    + 'Install Python from https://www.python.org/downloads/, run `uv python install`, '
    + 'or set `pythonPath` in your llmContext options.',
  )
}

export interface AnalyzerRunOptions {
  analyzerDir: string
  request: Record<string, unknown>
  pythonPath?: string
  install?: boolean
  cwd?: string
  log?: (msg: string) => void
  signal?: AbortSignal
}

export interface AnalyzerRunResult<T> {
  data: T
  stderr: string
  python: PythonResolution
}

/** Spawn the Python analyzer, feed it a JSON request and parse its JSON reply. */
export function runAnalyzer<T = Record<string, unknown>>(options: AnalyzerRunOptions): Promise<AnalyzerRunResult<T>> {
  const { analyzerDir, request, pythonPath, install, cwd, log = () => {}, signal } = options
  const workingDir = cwd ?? (request.root as string)
  if (workingDir && !existsSync(workingDir)) {
    return Promise.reject(new Error(`project root does not exist: ${workingDir}`))
  }
  const python = resolvePython({ pythonPath, install, log })
  const entry = join(analyzerDir, 'main.py')

  return new Promise((resolve, reject) => {
    const child = spawn(
      python.cmd,
      [...python.args, entry],
      { cwd: workingDir, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, signal },
    )

    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
      for (const line of chunk.split('\n')) {
        if (line.trim()) log(line.trim())
      }
    })
    child.on('error', (err: NodeJS.ErrnoException) => {
      // ENOENT points at the executable only when `path` is the python binary;
      // a missing cwd has no path and means the project root is wrong.
      if (err.code === 'ENOENT' && (!err.path || err.path === python.cmd)) {
        reject(new PythonNotFoundError(`could not start Python ("${python.cmd}"). Set \`pythonPath\`.`))
        return
      }
      reject(err)
    })
    child.on('close', (code) => {
      const trimmed = stdout.trim()
      if (!trimmed) {
        reject(new Error(`analyzer produced no output (exit ${code}).\n${stderr.slice(-2000)}`))
        return
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(trimmed.slice(trimmed.indexOf('{')))
      }
      catch {
        reject(new Error(`analyzer returned invalid JSON (exit ${code}).\n${stderr.slice(-2000)}`))
        return
      }
      const data = parsed as { ok?: boolean, error?: string, llmsTxt?: string }
      // `ok: false` with output is a policy failure (`--fail-on-unused`): the
      // result is still usable, so the caller decides the exit code.
      if (data.ok === false && !data.llmsTxt) {
        reject(new Error(data.error || 'analyzer failed'))
        return
      }
      resolve({ data: parsed as T, stderr, python })
    })

    child.stdin.end(`${JSON.stringify(request)}\n`)
  })
}
