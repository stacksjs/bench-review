import { Action } from '@stacksjs/actions'
import { Auth, isEmailVerified } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { request, response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation'
import { notify } from '../../Helpers/notifications'
import { sanitizeReviewHtml } from '../../Helpers/sanitizeReviewHtml'
import { recountReviewComments } from '../../Helpers/commentCount'

/**
 * POST /api/reviews/{id}/comments — author a comment under a review.
 *
 * Auto-published. Comments are short, fast, lower-stakes than the
 * reviews themselves — gating them behind a moderation queue would
 * kill the back-and-forth pattern Yelp-style discussion needs. Admin
 * can set status='rejected' to take a specific comment down; the
 * flagging system from #27 will extend to comments in a follow-up.
 *
 * Body length: 5–2000 chars. Above the title-of-a-review floor (10),
 * way below the body cap (10000) — comments are a sentence, not an
 * essay.
 *
 * `anonymized` accepted per bench-review#36 — same flag as reviews,
 * same render gating via publicReviewerFor in the GET endpoint.
 *
 * Counter sync: bumps `judge_reviews.comments`. Card listings read
 * the denormalised counter rather than COUNTing on every render.
 *
 * Resolves bench-review#44 (submit half).
 */
export default new Action({
  name: 'Submit Review Comment',
  description: 'Auto-publishing comment under a review',
  method: 'POST',
  validations: {
    id: {
      rule: schema.number().positive(),
      message: 'Invalid review id.',
    },
  },

  async handle() {
    const authUser = await Auth.user()
    const userId = (authUser as any)?.id
    if (!userId)
      return response.json({ error: 'Not authenticated' }, 401)

    // Same gate as writing a review (SubmitReviewAction). Commenting was
    // the one way to put text on a judge's page without ever proving an
    // address, which made a throwaway account's first useful action free
    // (bench-review#51).
    if (!isEmailVerified(authUser as any))
      return response.json({ error: 'Please verify your email address before commenting.' }, 403)

    const reviewId = Number(request.params?.id)

    // Body validation. Use the same sanitiser as reviews so a
    // pasted-from-Word comment doesn't bring its layout-style noise
    // to the page.
    const bodyInput = String(request.get?.('body') ?? '')
    const body = (await sanitizeReviewHtml(bodyInput)).trim()
    if (body.length < 5)
      return response.json({ error: 'Comment must be at least 5 characters.' }, 422)
    if (body.length > 2000)
      return response.json({ error: 'Comment must be at most 2000 characters.' }, 422)

    // Anonymity flag (bench-review#36).
    const anonRaw = request.get?.('anonymized')
    const anonymized = anonRaw === true || anonRaw === 'true' || anonRaw === 1 || anonRaw === '1' ? 1 : 0

    // Confirm the review exists and is commentable. A comment against
    // a missing review is noise — bail early so the moderator queue
    // isn't littered.
    const review = await db.selectFrom('judge_reviews')
      .select(['id', 'comments', 'status', 'user_id'])
      .where('id', '=', reviewId)
      .executeTakeFirst() as { id: number, comments: number | null, status: string, user_id: number | null } | undefined
    if (!review)
      return response.json({ error: 'Review not found' }, 404)

    // Comments only belong on published reviews. Pending/rejected rows
    // are author-private (ShowReviewAction gates them to the author),
    // so commenting on one means either the row isn't yours and you
    // shouldn't see it, or it is yours and you can't comment on it
    // anyway. 404 keeps unpublished rows invisible to non-authors —
    // same shape as a missing row, matching the read-side gate.
    if (review.status !== 'published')
      return response.json({ error: 'Review not found' }, 404)

    // Authors can't comment on their own review (mirrors the hidden
    // composer in the Comments UI and the self-like block in
    // LikeReviewAction).
    if (review.user_id != null && Number(review.user_id) === Number(userId))
      return response.json({ error: 'You can\'t comment on your own review.' }, 403)

    const now = new Date().toISOString()
    await db.insertInto('review_comments').values({
      judge_review_id: reviewId,
      user_id: Number(userId),
      body,
      anonymized,
      status: 'published',
      created_at: now,
      updated_at: now,
    } as any).execute()

    // Counter sync. Denormalised on judge_reviews so card lists can
    // read the count without JOINing. Best-effort — if the update
    // fails, the comment still landed; the count just drifts by one
    // until the next refresh. Tolerable.
    // Recount rather than nudge by one (bench-review#52). A read-modify-write
    // loses an update when two comments land together, and the loss is
    // permanent — every later +1 builds on a number nobody rechecks.
    await recountReviewComments(reviewId)
      .catch(() => {})

    // Tell the review's author somebody replied. Until now a comment was a
    // message into the void: the person it was addressed to had no way to
    // learn it existed short of revisiting their own review (bench-review#57).
    //
    // No self-notification: the action already 403s an author commenting on
    // their own review, and the explicit check keeps that guarantee local
    // rather than depending on a gate twenty lines up. Seeded rows with a
    // null user_id have nobody to tell.
    //
    // Best-effort, like every other notify() call: a dropped notification
    // must not fail a comment that is already in the database. notify()
    // swallows and logs its own errors.
    if (review.user_id != null && Number(review.user_id) !== Number(userId)) {
      await notify({
        userId: Number(review.user_id),
        // Preserve commenter anonymity: an anonymized comment must never leak
        // the commenter's user id or real name into the author's notifications.
        actorUserId: anonymized ? null : Number(userId),
        type: 'comment',
        reviewId,
      })
    }

    // Return the inserted row so the client can append optimistically.
    const inserted = await db.selectFrom('review_comments')
      .selectAll()
      .where('judge_review_id', '=', reviewId)
      .where('user_id', '=', Number(userId))
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirst() as Record<string, any> | undefined

    return response.json({ ok: true, comment: inserted }, 201)
  },
})
