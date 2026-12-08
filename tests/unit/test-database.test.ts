import { db, resolvedDatabaseConfig } from '@stacksjs/database'
import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { TEST_DB_PATH } from '../helpers/database'

/**
 * The suite's queries land in the scratch database, never in
 * `database/stacks.sqlite`, the developer's working copy.
 *
 * tests/setup.ts builds `database/stacks_testing.sqlite` and points the
 * database layer at it. Up to stacks 0.75.777 setting `DB_DATABASE` was
 * enough, because the first query read the path afresh. From 0.75.800 the
 * database layer copies the path into the query builder when it loads, which
 * happens during setup.ts's own imports, so the assignment came too late. The
 * first suite run on 0.75.800 (2026-12-09) wrote into the working copy: it
 * renamed and merged judges, redacted reviews, and deleted likes, comments
 * and notifications. That copy was restored from a backup.
 *
 * The first test asks SQLite which file the open connection is on, rather
 * than reading the config: the two disagreed in that run.
 */
describe('the test database', () => {
  test('framework queries open the scratch file', async () => {
    const rows = await db.unsafe('PRAGMA database_list') as Array<{ name: string, file: string }>
    const main = rows.find(row => row.name === 'main')
    expect(main?.file).toBe(resolve(TEST_DB_PATH))
  })

  test('the resolved database config names the scratch file', () => {
    const configured = String(resolvedDatabaseConfig().connections.sqlite.database)
    expect(resolve(configured)).toBe(resolve(TEST_DB_PATH))
  })
})
