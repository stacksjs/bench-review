import { Auth, hasAnyRole } from '@stacksjs/auth'
import { HttpError } from '@stacksjs/error-handling'
import { Middleware } from '@stacksjs/router'
import { isAdminSession } from '../Helpers/adminMfa'
import { bootRbac } from '../Helpers/rbac'
import { getRequestAuth } from '../Support/authContext'

/**
 * Admin Middleware
 *
 * Stops every request that isn't from a user with the `admin` role, signed
 * in through the admin sign-in: password, then the emailed code. The role
 * says who may use the panel. The `admin_sessions` row says this session
 * passed the code step. An admin who signed in at the public /login has the
 * role and an ordinary token, and is sent to sign in at /admin/login.
 *
 * Reuses the user resolved by `app/Middleware/Auth.ts` via `getRequestAuth`
 * when chained behind `auth`, falling back to `Auth.user()` when invoked
 * standalone (e.g. direct middleware tests).
 */
export default new Middleware({
  name: 'admin',
  priority: 4,

  async handle(request) {
    bootRbac()

    const user = getRequestAuth(request)?.user ?? await Auth.user()
    if (!user) {
      throw new HttpError(401, 'Unauthenticated.')
    }

    const isAdmin = await hasAnyRole(user as any, ['admin'])
    if (!isAdmin) {
      throw new HttpError(403, 'Admin role required.')
    }

    const token = await Auth.currentAccessToken()
    if (!token || !(await isAdminSession(Number(token.id), Number(user.id)))) {
      throw new HttpError(403, 'Sign in at /admin/login with your password and the emailed code.')
    }
  },
})
