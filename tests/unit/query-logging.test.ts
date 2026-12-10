import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

/**
 * One slow SELECT must not break the writes after it.
 *
 * For a SELECT slower than the slow threshold, the framework's query logger
 * runs EXPLAIN QUERY PLAN on the app's own connection. bun-query-builder keeps
 * that statement cached and never resets it, and SQLite counts an EXPLAIN as
 * still running until it is reset, so the connection's read never ends. Once
 * another process commits, every write on that connection fails at once with
 * "database is locked".
 *
 * In ./buddy dev that connection is the page worker's. Its write of the
 * token's updated_at fails, the framework's page gate reads the failure as
 * signed out, and a signed-in visitor lands on /login while the header, which
 * asks the API worker, still shows them signed in. Every gated page does it
 * until the dev server restarts.
 *
 * config/database.ts keeps EXPLAIN plans off unless
 * DB_QUERY_LOGGING_EXPLAIN_PLAN=true. Each run is a process of its own
 * (tests/helpers/slow-query-then-write.ts) on a throwaway SQLite file, because
 * a stuck connection would break every later test in this one.
 */

const projectRoot = join(import.meta.dir, '../..')

interface Outcome {
  explainPlan: boolean
  writes: string[]
}

function slowQueryThenWrite(extra: Record<string, string>): Outcome {
  const dir = mkdtempSync(join(tmpdir(), 'bench-query-logging-'))
  try {
    const file = join(dir, 'probe.sqlite')
    const setup = new Database(file)
    setup.exec('PRAGMA journal_mode = WAL; CREATE TABLE probe (id INTEGER PRIMARY KEY, token TEXT)')
    setup.close()

    // A value from the shell running the tests must not decide the default.
    const inherited: Record<string, string | undefined> = { ...process.env }
    delete inherited.DB_QUERY_LOGGING_EXPLAIN_PLAN

    const child = Bun.spawnSync([process.execPath, 'tests/helpers/slow-query-then-write.ts'], {
      cwd: projectRoot,
      env: { ...inherited, DB_CONNECTION: 'sqlite', DB_DATABASE: file, QUERY_LOGGING_PROBE: '1', ...extra },
    })
    const last = child.stdout.toString().trim().split('\n').at(-1) ?? ''
    if (child.exitCode !== 0 || !last.startsWith('{'))
      throw new Error(`tests/helpers/slow-query-then-write.ts exited ${child.exitCode}: ${child.stderr.toString().slice(-600)}`)
    return JSON.parse(last) as Outcome
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('query logging', () => {
  test('a slow SELECT leaves the writes after it working', () => {
    const outcome = slowQueryThenWrite({})
    expect(outcome.writes).toEqual(['ok', 'ok', 'ok'])
    expect(outcome.explainPlan).toBe(false)
  }, 30_000)

  // The control: the same steps with EXPLAIN plans on must still fail, or the
  // test above can no longer see the bug. If this starts failing, the
  // framework or bun:sqlite no longer leaves the EXPLAIN running, and the
  // plans can be turned back on.
  test('the control: with EXPLAIN plans on, a write after it fails', () => {
    const outcome = slowQueryThenWrite({ DB_QUERY_LOGGING_EXPLAIN_PLAN: 'true' })
    expect(outcome.explainPlan).toBe(true)
    expect(outcome.writes).toContain('database is locked')
  }, 30_000)
})
