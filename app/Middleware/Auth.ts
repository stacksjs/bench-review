import { Auth } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { HttpError } from '@stacksjs/error-handling'
import { log } from '@stacksjs/logging'
import { Middleware } from '@stacksjs/router'
import type { RequestAuthUser } from '../Support/authContext'
import { setRequestAuth } from '../Support/authContext'
import { assertSameOriginCookieMutation } from '../Support/sameOriginGuard'
import { sessionTokenOf } from '../Support/sessionCookie'

/**
 * Resolve the token owner once and reject the request if the account is
 * suspended (`users.banned_at` set).
 *
 * Fails OPEN on a lookup error (e.g. a DB that hasn't run the `banned_at`
 * migration yet): the token is already validated, so allowing is no worse
 * than pre-suspension behavior, and we must never break authentication over a
 * secondary check. A real ban throws 403.
 */
async function resolveAndAssertNotBanned(token: string): Promise<RequestAuthUser | null> {
  let resolvedUser: RequestAuthUser | null = null
  let row: { banned_at: string | null } | undefined
  try {
    const user = await Auth.getUserFromToken(token)
    const userId = Number((user as any)?.id)
    if (!user || !userId)
      return null
    resolvedUser = {
      id: userId,
      email: (user as any).email ?? null,
      name: (user as any).name ?? null,
      avatar: (user as any).avatar ?? null,
    }
    row = await db.selectFrom('users')
      .select(['banned_at'])
      .where('id', '=', userId)
      .executeTakeFirst() as { banned_at: string | null } | undefined
  }
  catch (err) {
    log.warn(`[middleware:auth] suspension check skipped: ${err instanceof Error ? err.message : String(err)}`)
    return resolvedUser
  }
  if (row?.banned_at)
    throw new HttpError(403, 'This account has been suspended. Contact support if you believe this is a mistake.')
  return resolvedUser
}

export default new Middleware({
  name: 'Auth',
  priority: 1,
  async handle(request) {
    // The token this request carries: an `Authorization: Bearer` header (API
    // clients and the iOS app), else the HttpOnly session cookie the sign-in
    // actions set. The page keeps no copy of the token, so the cookie is all
    // a browser sends.
    const session = sessionTokenOf(request)

    if (!session)
      throw new HttpError(401, 'Unauthorized. No token or session provided.')

    if (session.via === 'cookie')
      assertSameOriginCookieMutation(request)

    log.debug(`[middleware:auth] Validating ${session.via} token`)
    const isValid = await Auth.validateToken(session.token)
    if (!isValid)
      throw new HttpError(401, 'Unauthorized. Invalid token.')

    log.debug(`[middleware:auth] ${session.via} token valid`)
    const user = await resolveAndAssertNotBanned(session.token)
    setRequestAuth(request, { token: session.token, via: session.via, user })
  },
})
