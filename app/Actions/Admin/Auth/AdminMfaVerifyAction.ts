import { Action } from '@stacksjs/actions'
import { Auth, findToken, hasAnyRole } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { request, response } from '@stacksjs/router'
import { ADMIN_SESSION_TOKEN_NAME, recordAdminSession, verifyAdminLoginCode } from '../../../Helpers/adminMfa'
import { logModeration } from '../../../Helpers/auditLog'
import { bootRbac } from '../../../Helpers/rbac'
import { withSessionCookie } from '../../../Support/sessionCookie'
import { signedInUserOf } from '../../../Support/signedInUser'

/**
 * POST /api/admin/auth/mfa — step TWO of admin login (bench-review#56).
 *
 * Takes the opaque challenge from `AdminLoginAction` plus the 6 digits that
 * were emailed, and only now mints a session. Response shape matches what the
 * admin login used to return, so the client's token plumbing is unchanged.
 *
 * The role is checked AGAIN here, not taken on trust from step one. A
 * challenge is a few bytes in a table and the gap between the two requests is
 * ten minutes — long enough for an admin's role to have been revoked in
 * between, which is precisely the window someone removing a compromised
 * moderator cares about.
 *
 * `Auth.loginUsingId` rather than `Auth.login`: the password was verified in
 * step one and is deliberately not held anywhere between the two requests.
 *
 * The token it issues is recorded in `admin_sessions`, and the admin
 * middleware requires that record. The role alone is not enough: an admin
 * who signs in at the public /login has the role and never saw the code.
 *
 * The session cookie is installed here with `withSessionCookie`, which the
 * admin path was previously missing altogether — admin login returned a bare
 * JSON token while the public login installed an HttpOnly cookie, so an admin
 * session only ever lived in one tab's memory and did not survive a reload.
 */
/**
 * Admin sessions are capped at 8 hours with no refresh token: the panel can
 * unmask anonymous reviewers, so an idle admin cookie should not live 30 days.
 */
export const ADMIN_SESSION_TTL_MINUTES = 8 * 60

export default new Action({
  name: 'Admin MFA Verify',
  description: 'Exchange an admin login challenge plus emailed code for a session',
  method: 'POST',

  async handle() {
    bootRbac()

    const challenge = String(request.get?.('challenge') ?? '').trim()
    const code = String(request.get?.('code') ?? '').trim()

    if (!challenge || !code)
      return response.json({ error: 'Enter the code from your email.' }, 422)

    const verdict = await verifyAdminLoginCode(challenge, code)

    if (!verdict.ok) {
      // Distinguishable messages on purpose. Whoever is here already got
      // through the password, so there is no account to enumerate — and
      // telling an admin "that code expired" instead of "wrong code" is the
      // difference between them requesting a new one and them retyping the
      // same dead digits five times.
      const message = verdict.reason === 'expired'
        ? 'That code has expired. Sign in again to get a new one.'
        : verdict.reason === 'used'
          ? 'That code has already been used. Sign in again to get a new one.'
          : verdict.reason === 'locked'
            ? 'Too many incorrect codes. Sign in again to get a new one.'
            : verdict.reason === 'not_found'
              ? 'That sign-in attempt is no longer valid. Sign in again.'
              : 'That code is not right.'
      // 409 rather than 410 for a dead challenge: the framework's response
      // helper only accepts a fixed set of statuses and 410 is not in it.
      const status = verdict.reason === 'wrong_code' ? 401 : 409
      return response.json({ error: message }, status)
    }

    // Re-check suspension before minting a session: an admin suspended during
    // the 10-minute code window must not receive a token or admin_sessions row.
    const suspension = await db.selectFrom('users')
      .select(['banned_at'])
      .where('id', '=', verdict.userId)
      .executeTakeFirst() as { banned_at: string | null } | undefined
    if (suspension?.banned_at)
      return response.json({ error: 'This account has been suspended. Contact support if you believe this is a mistake.' }, 403)

    const result = await Auth.loginUsingId(verdict.userId, {
      name: ADMIN_SESSION_TOKEN_NAME,
      expiresInMinutes: ADMIN_SESSION_TTL_MINUTES,
      withRefreshToken: false,
    })
    if (!result)
      return response.json({ error: 'Could not start a session. Sign in again.' }, 401)

    const stillAdmin = await hasAnyRole(result.user, ['admin'])
    if (!stillAdmin) {
      await Auth.revokeToken(result.token as any).catch(() => {})
      return response.json({ error: 'This account does not have admin access.' }, 403)
    }

    // The admin middleware lets a token through only with this record, so a
    // session that could not be recorded is revoked rather than returned. It
    // would open the public site and nothing in the admin panel.
    const recorded = await markAdminSession(String(result.token), Number(result.user?.id))
    if (!recorded) {
      await Auth.revokeToken(result.token as any).catch(() => {})
      return response.json({ error: 'Could not record this admin session, so none was started. Sign in again.' }, 500)
    }

    // An admin signing in is worth a log line of its own. The reveal control
    // records who unmasked whom; this records who was in a position to.
    // Best-effort, unlike the reveal: refusing a correct second factor because
    // an audit insert failed would lock the panel over a logging problem.
    await logModeration({
      actorUserId: Number(result.user?.id),
      action: 'admin.login',
      targetType: 'user',
      targetId: Number(result.user?.id),
      note: 'Password plus emailed code.',
    })

    const profile = result.user?.id
      ? await signedInUserOf({ id: Number(result.user.id), email: result.user.email, name: result.user.name }).catch(() => ({
          id: result.user?.id,
          email: result.user?.email,
          name: result.user?.name,
        }))
      : {
          id: result.user?.id,
          email: result.user?.email,
          name: result.user?.name,
        }

    return withSessionCookie({
      access_token: result.token,
      refresh_token: result.refreshToken,
      token_type: 'Bearer',
      expires_in: result.expiresIn,
      token: result.token,
      admin_verified: true,
      user: profile,
    }, String(result.token), 200, result.expiresIn)
  },
})

/**
 * Record the token just issued as an admin session. False when it could not
 * be: the token was not found, or the insert failed.
 */
async function markAdminSession(plainTextToken: string, userId: number): Promise<boolean> {
  try {
    const issued = await findToken(plainTextToken)
    if (!issued || Number(issued.userId) !== userId)
      return false
    await recordAdminSession(Number(issued.id), userId)
    return true
  }
  catch (error) {
    console.error('[admin-login] could not record the admin session:', error)
    return false
  }
}
