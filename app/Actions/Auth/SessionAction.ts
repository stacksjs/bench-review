import type { EnhancedRequest } from '@stacksjs/bun-router'
import type { RequestInstance } from '@stacksjs/types'
import type { SignedInUser } from '../../Support/signedInUser'
import { Action } from '@stacksjs/actions'
import { Auth, findToken } from '@stacksjs/auth'
import { HttpError } from '@stacksjs/error-handling'
import authGate from '../../Middleware/Auth'
import { sessionTokenOf, withClearedSessionCookie } from '../../Support/sessionCookie'
import { signedInUserOf } from '../../Support/signedInUser'

/**
 * GET /api/auth/session: who is signed in. Every page asks this when it loads
 * (`syncSession` in resources/stores/auth.ts).
 *
 * A page cannot see its own session. The credential is an HttpOnly cookie on
 * purpose (app/Support/sessionCookie.ts), and the `auth-user` cookie the page
 * keeps for its header is only a copy. When the copy was lost and the session
 * was not, the header offered "Log in" over a session that worked, and /login,
 * whose gate does check the session, sent the visitor back to the home page.
 * Clearing cookies was the only way out. The page now asks here and believes
 * the answer over its copy.
 *
 * The answer is always a 200:
 *
 *   { user: { id, email, name, avatar, roles } }   signed in (the /api/me fields)
 *   { user: null }                                 not signed in
 *
 * Never a 401. Not being signed in is an answer, not an error, and the store
 * reads a 401 as "your session expired".
 *
 * "Signed in" means the `auth` middleware lets the request through, and the
 * middleware itself is what decides, so this answer and the gate in front of
 * every signed-in route cannot disagree.
 *
 * When the middleware refuses the session cookie (an unknown, revoked or
 * expired token, or a suspended account), the answer also clears it. A script
 * cannot remove an HttpOnly cookie, so otherwise a dead token would ride along
 * on every request until its 30 days ran out. Only a refusal clears it. An
 * error on the way is not one: `Auth.validateToken` throws when it cannot
 * reach the database rather than answering false, that becomes a 500, and the
 * store leaves the page as it was.
 */
export default new Action({
  name: 'SessionAction',
  description: 'Who is signed in, for the page. Never a 401.',
  method: 'GET',

  async handle(request: RequestInstance) {
    // The router hands an action the same request object it runs middleware
    // with. The cast bridges the static `RequestInstance` type actions are
    // written against to that runtime `EnhancedRequest` (as ShowReviewAction
    // does).
    const req = request as unknown as EnhancedRequest

    const session = sessionTokenOf(req)
    if (!session)
      return answer(null)

    try {
      await authGate.handle(req)
    }
    catch (error) {
      if (!isRefusal(error))
        throw error
      // A Bearer header is the client's own copy of a token, so refusing it
      // says nothing about the cookie, which may hold a newer session.
      return session.via === 'cookie'
        ? withClearedSessionCookie({ user: null })
        : answer(null)
    }

    const user = await Auth.getUserFromToken(session.token)
    if (!user)
      return answer(null)

    let expiresAt: number | undefined
    try {
      const tokenRow = await findToken(session.token) as { expiresAt?: Date | string | null, expires_at?: Date | string | null } | null
      const rawExp = tokenRow?.expiresAt ?? tokenRow?.expires_at
      if (rawExp) {
        const ms = rawExp instanceof Date ? rawExp.getTime() : new Date(rawExp).getTime()
        if (Number.isFinite(ms) && ms > Date.now())
          expiresAt = ms
      }
    }
    catch {
      // Optional expiry hint for the UI mirror cookie; never fail the check.
    }

    return answer(await signedInUserOf(user), expiresAt)
  },
})

/** What the `auth` middleware throws to turn a request away, as opposed to failing. */
function isRefusal(error: unknown): boolean {
  return error instanceof HttpError && (error.status === 401 || error.status === 403)
}

function answer(user: SignedInUser | null, expiresAt?: number): Response {
  const payload = expiresAt !== undefined ? { user, expires_at: expiresAt } : { user }
  return new Response(JSON.stringify(payload), {
    headers: {
      'Content-Type': 'application/json',
      // The answer depends on the visitor's cookie. A cached copy would tell
      // one visitor they are signed in as another.
      'Cache-Control': 'no-store',
    },
  })
}
