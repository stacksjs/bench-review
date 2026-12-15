import type { EnhancedRequest } from '@stacksjs/bun-router'
import type { RequestInstance } from '@stacksjs/types'
import type { SignedInUser } from '../../Support/signedInUser'
import { Action } from '@stacksjs/actions'
import { Auth, findToken } from '@stacksjs/auth'
import { HttpError } from '@stacksjs/error-handling'
import { isAdminSession } from '../../Helpers/adminMfa'
import authGate from '../../Middleware/Auth'
import { getRequestAuth } from '../../Support/authContext'
import { sessionTokenOf, withClearedSessionCookie } from '../../Support/sessionCookie'
import { signedInUserOf } from '../../Support/signedInUser'

/**
 * GET /api/auth/session: who is signed in. Every page asks this when it loads
 * (`syncSession` in resources/stores/auth.ts).
 *
 * The answer is always a 200:
 *
 *   { user: { id, email, name, avatar, roles }, admin_verified }  signed in
 *   { user: null, admin_verified: false }                         not signed in
 *
 * Never a 401. Not being signed in is an answer, not an error, and the store
 * reads a 401 as "your session expired".
 *
 * `admin_verified` is true only when the user holds the `admin` role AND this
 * exact token has a matching `admin_sessions` row from the MFA step — so
 * `AdminShell` and `adminStore` know immediately without a redundant 403
 * `/api/admin/me` probe on every load.
 */
export default new Action({
  name: 'SessionAction',
  description: 'Who is signed in, for the page. Never a 401.',
  method: 'GET',

  async handle(request: RequestInstance) {
    const req = request as unknown as EnhancedRequest

    const session = sessionTokenOf(req)
    if (!session)
      return answer(null, false)

    try {
      await authGate.handle(req)
    }
    catch (error) {
      if (!isRefusal(error))
        throw error
      // A Bearer header is the client's own copy of a token, so refusing it
      // says nothing about the cookie, which may hold a newer session.
      return session.via === 'cookie'
        ? withClearedSessionCookie({ user: null, admin_verified: false })
        : answer(null, false)
    }

    // Reuse the user already resolved by authGate to avoid duplicate token/user lookups.
    const user = getRequestAuth(req)?.user ?? await Auth.getUserFromToken(session.token)
    if (!user)
      return answer(null, false)

    const signedInUser = await signedInUserOf(user)
    const hasAdminRole = signedInUser.roles.includes('admin')

    let expiresAt: number | undefined
    let adminVerified = false
    try {
      const tokenRow = await findToken(session.token) as {
        id?: number | string
        expiresAt?: Date | string | null
        expires_at?: Date | string | null
      } | null
      const rawExp = tokenRow?.expiresAt ?? tokenRow?.expires_at
      if (rawExp) {
        const ms = rawExp instanceof Date ? rawExp.getTime() : new Date(rawExp).getTime()
        if (Number.isFinite(ms) && ms > Date.now())
          expiresAt = ms
      }
      if (hasAdminRole && tokenRow?.id !== undefined)
        adminVerified = await isAdminSession(Number(tokenRow.id), Number(user.id))
    }
    catch {
      // Optional expiry hint and MFA verification lookup; never fail the session check.
    }

    return answer(signedInUser, adminVerified, expiresAt)
  },
})

/** What the `auth` middleware throws to turn a request away, as opposed to failing. */
function isRefusal(error: unknown): boolean {
  return error instanceof HttpError && (error.status === 401 || error.status === 403)
}

function answer(user: SignedInUser | null, adminVerified: boolean, expiresAt?: number): Response {
  const payload = expiresAt !== undefined
    ? { user, admin_verified: adminVerified, expires_at: expiresAt }
    : { user, admin_verified: adminVerified }
  return new Response(JSON.stringify(payload), {
    headers: {
      'Content-Type': 'application/json',
      // The answer depends on the visitor's cookie. A cached copy would tell
      // one visitor they are signed in as another.
      'Cache-Control': 'no-store',
    },
  })
}
