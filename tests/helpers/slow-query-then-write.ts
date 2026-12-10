/**
 * Run by tests/unit/query-logging.test.ts, in a process of its own, on a
 * throwaway SQLite file the test creates. Not a test file itself.
 *
 * It does what a dev server worker does around one slow SELECT: it hands the
 * framework's query logger a query that took longer than the slow threshold,
 * lets a second connection commit (the other worker), and writes through the
 * framework's own connection. It prints one line of JSON: whether EXPLAIN
 * plans were on, and what each write answered.
 *
 * It runs apart from the test because a stuck connection cannot be unstuck:
 * in the test's own process it would break every later test that writes.
 */
import { Database } from 'bun:sqlite'
import { realpathSync } from 'node:fs'
import process from 'node:process'

const file = process.env.DB_DATABASE ?? ''
if (!process.env.QUERY_LOGGING_PROBE || !file) {
  console.error('Run by tests/unit/query-logging.test.ts, which creates the database this writes to.')
  process.exit(2)
}

// The logger writes to storage/logs whatever its config says, and its
// "Query slow" warning for this made-up query would land in the app's real
// log. It reads LOG_LEVEL each time it logs, so errors only.
process.env.LOG_LEVEL = 'error'

const { config } = await import('@stacksjs/config')
const { db, logQuery } = await import('@stacksjs/database')

// SQLite names the file by its real path (/private/var/... for a macOS temp
// folder), so compare real paths.
const expected = realpathSync(file)
const open = await db.unsafe('PRAGMA database_list').execute() as Array<{ file: string }>
if (!open.some(row => row.file && realpathSync(row.file) === expected)) {
  console.error(`The framework opened another database, not ${file}. Nothing was written.`)
  process.exit(2)
}

const other = new Database(file)
other.exec('PRAGMA busy_timeout = 2000')

const writes: string[] = []
async function write(): Promise<void> {
  other.exec('INSERT INTO probe (token) VALUES (\'other worker\')')
  try {
    await db.unsafe('INSERT INTO probe (token) VALUES (\'app\')').execute()
    writes.push('ok')
  }
  catch (error) {
    writes.push((error as Error).message)
  }
}

const queryLogging = config.database.queryLogging
await write()
await logQuery({
  query: { sql: 'SELECT id FROM probe WHERE token = ?', parameters: ['app'] },
  queryDurationMillis: queryLogging.slowThreshold + 27,
})
await write()
await write()

// The last line of stdout is what the test reads.
process.stdout.write(`${JSON.stringify({ explainPlan: queryLogging.analysis.explainPlan, writes })}\n`)
process.exit(0)
