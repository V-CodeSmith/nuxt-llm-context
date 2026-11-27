import { describe, expect, it } from 'vitest'
import { ArgError, parseArgs } from '../src/cli/args'
import type { ScanArgs } from '../src/cli/args'

describe('parseArgs', () => {
  it('defaults to scan in cwd and writes the file', () => {
    const args = parseArgs([]) as ScanArgs
    expect(args.command).toBe('scan')
    expect(args.write).toBe(true)
    expect(args.include).toEqual([])
  })

  it('accepts the init command', () => {
    expect(parseArgs(['init']).command).toBe('init')
    expect(parseArgs(['init', '--force'])).toMatchObject({ command: 'init', force: true })
  })

  it('rejects scan-only flags on init', () => {
    expect(() => parseArgs(['init', '--max-tokens', '10'])).toThrow(/only valid for `scan`/)
  })

  it('parses repeated globs and inline values', () => {
    const args = parseArgs([
      'scan',
      '--include=pages/**',
      '--exclude',
      'legacy/',
      '--exclude',
      '**/*.stories.ts',
      '--max-tokens=800',
    ]) as ReturnType<typeof parseArgs> & { include: string[], exclude: string[], maxTokens: number }
    expect(args.include).toEqual(['pages/**'])
    expect(args.exclude).toEqual(['legacy/', '**/*.stories.ts'])
    expect(args.maxTokens).toBe(800)
  })

  it('--stdout implies no write', () => {
    const args = parseArgs(['scan', '--stdout']) as ReturnType<typeof parseArgs> & { write: boolean, stdout: boolean }
    expect(args.stdout).toBe(true)
    expect(args.write).toBe(false)
  })

  it('rejects unknown flags', () => {
    expect(() => parseArgs(['--nope'])).toThrow(ArgError)
  })

  it('rejects a flag without its value', () => {
    expect(() => parseArgs(['--root'])).toThrow(/requires a value/)
    expect(() => parseArgs(['--max-tokens=0'])).toThrow(/positive number/)
  })

  it('rejects stray positional arguments instead of ignoring them', () => {
    expect(() => parseArgs(['scan', 'legacy'])).toThrow(/unexpected argument/)
  })
})
