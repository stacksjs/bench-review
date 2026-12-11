import { Action } from '@stacksjs/actions'
import { Auth, getUserRoles } from '@stacksjs/auth'
import { bootRbac } from '../../../Helpers/rbac'

/**
 * GET /api/admin/me — returns the signed-in admin's identity and roles.
 *
 * Behind both `auth` and `admin` middleware, so a 200 here proves the caller
 * holds both the `admin` role and an MFA-verified `admin_sessions` token.
 * Replaces the previous workaround of searching `/api/admin/users?q=<email>`.
 */
export default new Action({
  name: 'Admin Me',
  description: 'Return the authenticated admin user and roles',
  method: 'GET',

  async handle() {
    bootRbac()

    const user = await Auth.user()
    const userId = Number((user as any)?.id)
    if (!user || !userId) {
      return new Response(JSON.stringify({ error: 'Unauthenticated.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      })
    }

    const roles = await getUserRoles(userId)

    return new Response(JSON.stringify({
      user: {
        id: userId,
        email: (user as any).email ?? '',
        name: (user as any).name ?? '',
        roles: roles.map(r => ({
          id: r.id,
          name: r.name,
          guard_name: r.guard_name,
        })),
      },
    }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
    })
  },
})
