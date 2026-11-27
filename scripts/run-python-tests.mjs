#!/usr/bin/env node
/** Run the analyzer's unittest suite with whatever Python the bootstrap finds. */
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolvePython } from '../src/core/python.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

let python
try {
  python = resolvePython({ pythonPath: process.env.LLM_CONTEXT_PYTHON, log: m => console.error(m) })
}
catch (error) {
  console.error(error.message)
  process.exit(1)
}

const res = spawnSync(
  python.cmd,
  [...python.args, '-m', 'unittest', 'discover', '-s', 'analyzer/tests', '-t', 'analyzer', '-v'],
  { cwd: root, stdio: 'inherit' },
)
process.exit(res.status ?? 1)
