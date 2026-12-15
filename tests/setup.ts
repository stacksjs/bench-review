import { resolve } from 'node:path'
import process from 'node:process'
import { setupTestEnvironment } from '@stacksjs/testing'
import { buildTestDatabase, TEST_DB_PATH } from './helpers/database'

/**
 * Test Setup
 *
 * A place to register logic that should run before the tests run.
 * e.g. you may abstract your module mocks here, if you want
 * to prevent the original module from being evaluated.
 *
 * ## Why the DOM is NOT registered here
 *
 * `bun test` has no `document`, and `setupTestEnvironment()` does not add one
 * (`@stacksjs/testing` depends only on `@stacksjs/auth` and
 * `@stacksjs/ts-cloud`). happy-dom supplies it — but registering it *globally*
 * from this preload breaks server-side tests, so it is done per-file instead.
 *
 * `GlobalRegistrator.register()` swaps `Request`, `Response` and `Headers` for
 * happy-dom's BROWSER implementations, and the Fetch spec classes `Set-Cookie`
 * and `Cookie` as forbidden header names — so a browser `Headers` silently
 * drops them. Measured directly:
 *
 *     new Response('x', { headers: { 'Set-Cookie': 'a=b; HttpOnly' } })
 *       .headers.get('set-cookie')
 *     // happy-dom registered -> null
 *     // after unregister()   -> "a=b; HttpOnly"
 *
 * With a global DOM, `tests/unit/session-cookie.test.ts` — which exists
 * precisely to prove the session cookie carries `HttpOnly` — could not observe
 * a single `Set-Cookie` header, and three of its assertions failed against code
 * that was working correctly. A test environment that silently hides the
 * security property under test is worse than one with no DOM at all.
 *
 * So: a test that needs a DOM registers it itself and tears it down after. See
 * `tests/feature/ui.test.ts` for the pattern.
 */

/**
 * Redirect every database read and write to a scratch file before any test
 * runs.
 *
 * Without this the suite talks to `database/stacks.sqlite` — the developer's
 * working copy, holding the real 2,740-judge import. A test that writes there
 * destroys local state and makes its own result depend on whatever was
 * already in the table. Measured with a probe test: no override, 2,740
 * judges.
 *
 * Setting `DB_DATABASE` stopped being enough in stacks 0.75.800. The imports
 * at the top of this file load the database layer, which copies `.env`'s path
 * into the query builder as it loads, and the first query no longer reads the
 * path again. The first suite run on 0.75.800 wrote into the working copy
 * that way. So the layer is handed the scratch file through its own API, as
 * the framework's `isolateTestDatabase()` does, and the run stops unless
 * SQLite confirms the open connection is on that file.
 */
process.env.DB_CONNECTION = 'sqlite'
process.env.DB_DATABASE = buildTestDatabase(TEST_DB_PATH)

setupTestEnvironment()

await useScratchDatabase(process.env.DB_DATABASE)

/** Point the framework's database layer at `path`, then check that it took. */
async function useScratchDatabase(path: string): Promise<void> {
  const { awaitConfig, config } = await import('@stacksjs/config')
  const { db, ensureDatabaseConfigLoaded, initializeDbConfig } = await import('@stacksjs/database')

  // The layer applies config/database.ts once, at its first query. Run that
  // now, so it cannot run later and bring back the path config/database.ts
  // read from `.env`.
  await awaitConfig()
  await ensureDatabaseConfigLoaded()

  // Set on the live config section as well, so anything that reads the
  // config again after this gets the scratch file too.
  const sqlite = config.database?.connections?.sqlite
  if (!sqlite)
    throw new Error('tests/setup.ts: config/database.ts has no sqlite connection to point at the scratch database.')
  sqlite.database = path
  initializeDbConfig(config as Parameters<typeof initializeDbConfig>[0])

  // Fail closed. Ask SQLite which file the connection has open, and stop the
  // whole run before any test can write if it is not the scratch file.
  const rows = await db.unsafe('PRAGMA database_list') as Array<{ name: string, file: string }>
  const opened = rows.find(row => row.name === 'main')?.file
  if (opened !== resolve(path))
    throw new Error(`tests/setup.ts: queries would go to ${opened ?? 'an unknown file'}, not the scratch database ${resolve(path)}. Refusing to run the suite.`)
}
