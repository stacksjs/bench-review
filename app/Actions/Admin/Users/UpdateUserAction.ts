import { Action } from '@stacksjs/actions'
import { Auth } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { request, response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation'
import { logModeration } from '../../../Helpers/auditLog'

/**
 * PATCH /api/admin/users/{id} — update a user's name / email.
 *
 * Body fields are optional individually; at least one must be present
 * or the request is a no-op (still 200, but indicates `updated: 0`
 * so the client knows nothing changed). Email uniqueness is enforced
 * against the existing users table — a duplicate returns 422.
 *
 * Password changes are deliberately NOT supported here. Resetting a
 * user's password is a separate flow that goes through the email-
 * reset link; admins shouldn't have a one-click "change anyone's
 * password" surface (audit, blast radius, social engineering risk).
 */
export default new Action({
  name: 'Admin Update User',
  description: 'Admin patch of a user\'s name and/or email',
  method: 'PATCH',
  validations: {
    id: {
      rule: schema.number().positive(),
      message: 'Invalid user id.',
    },
  },

  async handle() {
    const userId = Number(request.params?.id)

    const nameInput = request.get?.('name')
    const emailInput = request.get?.('email')

    const patch: Record<string, unknown> = {}
    if (typeof nameInput === 'string' && nameInput.trim().length > 0)
      patch.name = nameInput.trim()
    if (typeof emailInput === 'string' && emailInput.trim().length > 0) {
      const newEmail = emailInput.trim().toLowerCase()
      // Lightweight email shape check — full validation lives in the
      // schema lib but route-level validations only cover path params
      // here. Cheap enough to do inline.
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail))
        return response.json({ error: 'Invalid email address.' }, 422)
      patch.email = newEmail
    }

    if (Object.keys(patch).length === 0)
      return response.json({ ok: true, updated: 0 })

    const target = await db.selectFrom('users')
      .select(['id', 'email'])
      .where('id', '=', userId)
      .executeTakeFirst() as { id: number, email: string } | undefined

    if (!target)
      return response.json({ error: 'User not found.' }, 404)

    const emailChanged = Boolean(patch.email && patch.email !== target.email)
    if (emailChanged) {
      const dupe = await db.selectFrom('users')
        .select(['id'])
        .where('email', '=', patch.email)
        .executeTakeFirst()
      if (dupe)
        return response.json({ error: 'That email is already in use.' }, 422)
      // Email changed — require re-verification of the new address.
      patch.email_verified_at = null
    }

    await db.updateTable('users')
      .set({ ...patch, updated_at: new Date().toISOString() } as any)
      .where('id', '=', userId)
      .execute()

    // Invalidate MFA codes and admin sessions when an account's email changes
    // so pending codes sent to the old address cannot authenticate the account.
    if (emailChanged) {
      try {
        await db.deleteFrom('admin_login_codes').where('user_id', '=', userId).execute()
      }
      catch {}
      try {
        await db.deleteFrom('admin_sessions').where('user_id', '=', userId).execute()
      }
      catch {}
    }

    const actor = await Auth.user().catch(() => null)
    const actorId = Number((actor as any)?.id ?? 0)
    if (actorId > 0) {
      await logModeration({
        actorUserId: actorId,
        action: 'user.update',
        targetType: 'user',
        targetId: userId,
        note: emailChanged ? 'Updated user profile and email' : 'Updated user profile',
      })
    }

    const updated = await db.selectFrom('users')
      .select(['id', 'email', 'name', 'created_at', 'updated_at'])
      .where('id', '=', userId)
      .executeTakeFirst()

    return response.json({ ok: true, updated: 1, user: updated })
  },
})
