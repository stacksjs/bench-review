import { Action } from '@stacksjs/actions'
import { Auth, hasAnyRole } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { request, response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation'
import { ADMIN_MFA_TTL_SECONDS, issueAdminLoginCode, maskEmail, mayLogCodeToConsole } from '../../../Helpers/adminMfa'
import { bootRbac } from '../../../Helpers/rbac'

/**
 * POST /api/admin/auth/login — step ONE of admin login (bench-review#56).
 *
 * A correct admin password no longer produces a session. It produces a
 * challenge, and a 6-digit code goes to the address on the account;
 * `AdminMfaVerifyAction` turns the two into a token.
 *
 * Why the admin panel in particular: it is the surface where a moderator can
 * see which real person wrote an anonymous review of a named judge. A single
 * reused or phished password used to be the entire control standing between
 * an attacker and that, and nothing about reading the queue is an event that
 * leaves a trace. The password is still necessary — it is just no longer
 * sufficient.
 *
 * Uses `Auth.withVerifiedCredentials()` (same as `LoginAction`) so no
 * throwaway token is ever minted or left behind if revocation fails, and
 * suspended accounts (`users.banned_at`) are refused with 403 before any
 * MFA code is issued.
 *
 * The role gate still runs AFTER the credential check, so a non-admin who
 * knows their password gets a 403 and never learns whether a second factor
 * would have been asked for.
 */
export default new Action({
  name: 'Admin Login',
  description: 'Verify admin credentials and email a second-factor code',
  method: 'POST',
  validations: {
    email: {
      rule: schema.string().email(),
      message: 'Email must be a valid email address.',
    },
    password: {
      rule: schema.string().min(6).max(255),
      message: 'Password must be between 6 and 255 characters.',
    },
  },

  async handle() {
    bootRbac()

    const email = String(request.get?.('email') ?? '')
    const password = String(request.get?.('password') ?? '')

    const decision = await Auth.withVerifiedCredentials({ email, password }, async (authedUser) => {
      const adminId = Number(authedUser.id)
      const suspension = await db.selectFrom('users')
        .select(['banned_at'])
        .where('id', '=', adminId)
        .executeTakeFirst() as { banned_at: string | null } | undefined
      if (suspension?.banned_at)
        return { kind: 'suspended' as const }

      const isAdmin = await hasAnyRole(authedUser, ['admin'])
      if (!isAdmin)
        return { kind: 'not_admin' as const }

      return {
        kind: 'ok' as const,
        id: adminId,
        email: String(authedUser.email ?? ''),
      }
    })

    if (!decision)
      return response.json({ error: 'Incorrect email or password' }, 401)

    if (decision.kind === 'suspended')
      return response.json({ error: 'This account has been suspended. Contact support if you believe this is a mistake.' }, 403)

    if (decision.kind === 'not_admin')
      return response.json({ error: 'This account does not have admin access.' }, 403)

    const adminId = decision.id
    const adminEmail = decision.email
    if (!adminId || !adminEmail) {
      // An admin row with no id or no address cannot be sent a code, and
      // falling back to "let them in" would make the factor optional in
      // exactly the case where something is already wrong.
      console.error('[admin-login] admin has no id/email — cannot issue a second factor.')
      return response.json({ error: 'This account cannot complete the security check. Contact the site owner.' }, 500)
    }

    const issued = await issueAdminLoginCode(adminId)

    try {
      const { mail } = await import('@stacksjs/email')
      // `sendOrFail`, not `send`: `send()` does not throw when the delivery
      // fails, it resolves `{ success: false }`, and with it the catch below
      // never ran. A dead mail server answered "code sent" and printed
      // nothing, even in development.
      await mail.sendOrFail({
        to: adminEmail,
        subject: `Your Bench Review admin code: ${issued.code}`,
        // The code is in the subject as well as the body so it is readable
        // from a notification without opening the mail.
        text: `Your admin sign-in code is ${issued.code}\n\nIt expires in ${Math.round(ADMIN_MFA_TTL_SECONDS / 60)} minutes and can only be used once.\n\nIf you did not just try to sign in to the Bench Review admin panel, someone has your password. Change it now.\n\n— Bench Review\n`,
      })
    }
    catch (err) {
      console.warn('[admin-login] could not email the login code.', err instanceof Error ? err.message : err)
      if (mayLogCodeToConsole()) {
        // Local development usually has no SMTP, and an admin panel that
        // cannot be logged into locally is an admin panel that stops being
        // tested. Never reachable in production — see `mayLogCodeToConsole`.
        console.warn(`[admin-login] DEV ONLY — login code for ${adminEmail} is ${issued.code}`)
      }
      else {
        // Fail CLOSED. A code nobody received is not a factor that was
        // satisfied, and handing out a session because the mailer is down
        // would make the control evaporate exactly when the site is already
        // having a bad day.
        return response.json({ error: 'Could not send your login code. Try again shortly.' }, 503)
      }
    }

    return response.json({
      mfa_required: true,
      challenge: issued.challenge,
      sent_to: maskEmail(adminEmail),
      expires_in: ADMIN_MFA_TTL_SECONDS,
    })
  },
})
