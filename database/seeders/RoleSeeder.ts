import { Seeder } from '@stacksjs/database'
import { seedDefaultRoles } from '@stacksjs/auth'
import { bootRbac } from '../../app/Helpers/rbac'

/**
 * Seeds the three default role packs every Stacks dashboard
 * understands by name: `admin`, `dev`, `client`.
 *
 * Wraps the framework's `seedDefaultRoles()` (see
 * `storage/framework/core/auth/src/rbac-seed.ts`). The framework
 * helper is idempotent — re-running the seeder leaves existing
 * rows untouched and only INSERTs the missing ones, so this is
 * safe to call from CI, post-deploy hooks, or after a
 * `migrate:fresh`.
 *
 * Runs first. Every seeder in this directory declares a `static order`, which
 * the runner sorts on before it falls back to the file name, so nothing here
 * depends on how the names happen to sort. `UserSeeder` still calls
 * `seedDefaultRoles()` itself so that it can be run on its own.
 */
export default class RoleSeeder extends Seeder {
  static order = 10

  async run(): Promise<void> {
    bootRbac()
    const result = await seedDefaultRoles()
    if (result.created.length > 0)
      console.log(`[RoleSeeder] Created ${result.created.length} role(s): ${result.created.map(r => r.name).join(', ')}`)
    if (result.skipped.length > 0)
      console.log(`[RoleSeeder] Skipped ${result.skipped.length} existing role(s): ${result.skipped.map(s => s.name).join(', ')}`)
  }
}
