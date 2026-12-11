import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { response } from '@stacksjs/router'
import { authorRef, isAnonymized } from '../../Helpers/anonymityMask'

/**
 * GET /api/admin/moderation-log — the moderation audit trail (most recent
 * first). Each row is attributed to the acting admin; actor names are
 * resolved in a second query (no join — bqb #1023).
 *
 * Self-edit entries (`action === 'review.edit'`) on anonymized reviews are
 * masked with `authorRef` so the audit log never bypasses the reasoned
 * author-reveal gate (`POST /api/admin/reviews/{id}/author`).
 */
export default new Action({
  name: 'Admin Moderation Log',
  description: 'List recent moderation actions (audit trail)',
  method: 'GET',
  async handle() {
    const rows = await db.selectFrom('moderation_logs')
      .select(['id', 'actor_user_id', 'action', 'target_type', 'target_id', 'note', 'created_at'])
      .orderBy('created_at', 'desc')
      .limit(200)
      .execute() as Array<Record<string, any>>

    // Identify which `review.edit` rows belong to anonymized reviews so we
    // never resolve or return the real author name/id for them.
    const editedReviewIds = Array.from(new Set(
      rows
        .filter(r => r.action === 'review.edit' && r.target_type === 'review' && Number(r.target_id) > 0)
        .map(r => Number(r.target_id)),
    ))
    const anonReviewIds = new Set<number>()
    if (editedReviewIds.length > 0) {
      const revRows = await db.selectFrom('judge_reviews')
        .select(['id', 'anonymized'])
        .where('id', 'in', editedReviewIds as any)
        .execute() as Array<{ id: number, anonymized: number | boolean | null }>
      for (const rv of revRows) {
        if (isAnonymized(rv))
          anonReviewIds.add(Number(rv.id))
      }
    }

    const actorIds = Array.from(new Set(
      rows
        .filter(r => !(r.action === 'review.edit' && r.target_type === 'review' && anonReviewIds.has(Number(r.target_id))))
        .map(r => Number(r.actor_user_id))
        .filter(Boolean),
    ))
    const nameById = new Map<number, string>()
    if (actorIds.length > 0) {
      const actors = await db.selectFrom('users')
        .select(['id', 'name', 'email'])
        .where('id', 'in', actorIds as any)
        .execute() as Array<{ id: number, name: string | null, email: string | null }>
      for (const a of actors)
        nameById.set(Number(a.id), a.name || a.email || `User #${a.id}`)
    }

    const logs = rows.map((r) => {
      const isMaskedEdit = r.action === 'review.edit'
        && r.target_type === 'review'
        && anonReviewIds.has(Number(r.target_id))
      if (isMaskedEdit) {
        const ref = Number(r.actor_user_id) > 0 ? ` · ${authorRef(Number(r.actor_user_id))}` : ''
        return {
          ...r,
          actor_user_id: null,
          actor_name: `Anonymous${ref}`,
        }
      }
      return {
        ...r,
        actor_name: nameById.get(Number(r.actor_user_id)) || `User #${r.actor_user_id}`,
      }
    })

    return response.json({ logs })
  },
})
