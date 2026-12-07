import { db, Seeder } from '@stacksjs/database'
import { env } from '@stacksjs/env'
import { recountReviewComments } from '../../app/Helpers/commentCount'
import { notify } from '../../app/Helpers/notifications'
import type { NotificationType } from '../../app/Helpers/notifications'
import { findFixtureJudgeId } from './JudgeSeeder'
import { REVIEWED_JUDGES } from './ReviewSeeder'

/**
 * Demo activity on top of the fixture reviews: likes, comments, follows,
 * notifications, reviews waiting in the moderation queue, a rejected one and
 * an open flag.
 *
 * The other seeders create things. This one makes them look used, so a fresh
 * checkout shows what the app is for: counts on the cards, a thread under a
 * review, a bell with something in it, and work waiting for an admin.
 *
 * Every row obeys the rules the endpoints enforce, because data the app could
 * not have produced is data the app has never been tested against:
 *
 *   - nobody likes or comments on their own review
 *   - a comment count is recounted from the table, never written
 *   - notifications go through `notify()`
 *   - a user has one live review per judge
 *
 * Idempotent: each row is keyed on what makes it unique, so a second run adds
 * nothing.
 *
 * Does nothing in production. Invented engagement on a site where people read
 * reviews of real judges would be a lie told to every visitor.
 */

type Handle = 'alice' | 'bob' | 'carol'

/** Who marked which fixture review helpful. Never the review's own author. */
const LIKES: Array<[title: string, by: Handle[]]> = [
  ['A Voice of Reason on the Bench', ['bob', 'carol']],
  ['Sharp Questioning, Deep Engagement', ['alice', 'carol']],
  ['Plainspoken & Persuasive', ['alice']],
  ['Decades of Experience on Display', ['bob']],
  ['Disappointing Experience in Department 15', ['alice', 'bob']],
  ['Top-Tier Professionalism', ['alice', 'bob']],
  ['Justice & Patience', ['alice', 'bob', 'carol']],
  ['Court Was Run Like a Tight Ship', ['carol']],
  ['Mixed Bag, Honestly', ['alice']],
]

const COMMENTS: Array<{ review: string, by: Handle, body: string }> = [
  { review: 'A Voice of Reason on the Bench', by: 'bob', body: 'Matches my experience. The read-back habit is real, and it saves everyone time.' },
  { review: 'A Voice of Reason on the Bench', by: 'carol', body: 'Good to know about the schedule. I have an argument there next term.' },
  { review: 'Sharp Questioning, Deep Engagement', by: 'alice', body: 'The point about record citations is the best advice on this page.' },
  { review: 'Disappointing Experience in Department 15', by: 'alice', body: 'Sorry it went that way. Was this a motion calendar day? Those always feel rushed.' },
  { review: 'Justice & Patience', by: 'carol', body: 'Agreed on the patience. A self-represented party was allowed to finish every time.' },
  { review: 'Mixed Bag, Honestly', by: 'bob', body: 'Fair summary. I came away with the same impression on a different matter.' },
]

const FOLLOWS: Array<[by: Handle, judges: string[]]> = [
  ['alice', ['Hon. Sonia Sotomayor', 'Hon. Lewis A. Kaplan', 'Hon. Tanya S. Chutkan']],
  ['bob', ['Hon. John G. Roberts Jr.', 'Hon. Elena Kagan']],
  ['carol', ['Hon. Arthur F. Engoron']],
]

/**
 * Reviews that are NOT published, so the admin queue and the author's own
 * "my reviews" list have every state to show. A rejected review does not count
 * against the one-live-review-per-judge rule; the pending ones are on judges
 * their author has not reviewed.
 */
const QUEUE: Array<{ judge: string, by: Handle, status: 'pending' | 'rejected', title: string, rating: number, type: 'positive' | 'negative' | 'neutral', content: string }> = [
  {
    judge: 'Hon. Sonia Sotomayor',
    by: 'carol',
    status: 'pending',
    title: 'Thorough, and Tough on Both Sides',
    rating: 4,
    type: 'positive',
    content: '<p>Every question came from the record. Counsel on both sides were pressed equally hard, and nobody was allowed to answer a different question from the one asked.</p><p>Come prepared to give page numbers. It is a demanding bench, and a fair one.</p>',
  },
  {
    judge: 'Hon. Tanya S. Chutkan',
    by: 'bob',
    status: 'pending',
    title: 'Efficient Calendar, Clear Rulings',
    rating: 4,
    type: 'positive',
    content: '<p>Hearings started on time and ended with a ruling or a date for one. Scheduling orders were realistic and then actually enforced, which is rarer than it should be.</p>',
  },
  {
    judge: 'Hon. Elena Kagan',
    by: 'bob',
    status: 'rejected',
    title: 'Did Not Like the Outcome',
    rating: 1,
    type: 'negative',
    content: '<p>We lost, and I think that says everything anyone needs to know.</p>',
  },
]

const FLAGS: Array<{ review: string, by: Handle, reason: string, details: string }> = [
  { review: 'Disappointing Experience in Department 15', by: 'bob', reason: 'inaccurate', details: 'Department 15 did not hear civil motions during the period this describes.' },
]

/** The first review each author had approved, for an "approved" notification. */
const APPROVED = ['A Voice of Reason on the Bench', 'Sharp Questioning, Deep Engagement', 'Plainspoken & Persuasive']

interface ReviewRow { id: number, user_id: number | null, status: string }

export default class DemoActivitySeeder extends Seeder {
  static order = 70

  async run(): Promise<void> {
    if (String(env.APP_ENV ?? '').toLowerCase() === 'production') {
      console.log('[DemoActivitySeeder] Skipped: demo activity is never seeded in production.')
      return
    }

    const users = new Map<Handle, number>()
    for (const handle of ['alice', 'bob', 'carol'] as Handle[]) {
      const user = await db.selectFrom('users' as any)
        .select(['id'] as any)
        .where('email' as any, '=', `${handle}@example.com`)
        .executeTakeFirst() as { id: number } | undefined
      if (user?.id)
        users.set(handle, user.id)
    }
    if (users.size < 3) {
      console.warn('[DemoActivitySeeder] Skipped: the fixture users are missing. Run UserSeeder first.')
      return
    }
    const userId = (handle: Handle): number => users.get(handle) as number

    // Fixture reviews are found by title, but only among the fixture judges:
    // a real review that happens to share a title is never touched.
    const judgeIds: number[] = []
    for (const name of REVIEWED_JUDGES) {
      const id = await findFixtureJudgeId(name)
      if (id)
        judgeIds.push(id)
    }
    if (judgeIds.length === 0) {
      console.warn('[DemoActivitySeeder] Skipped: no fixture judges. Run JudgeSeeder and ReviewSeeder first.')
      return
    }

    const findReview = async (title: string): Promise<ReviewRow | undefined> =>
      await db.selectFrom('judge_reviews' as any)
        .select(['id', 'user_id', 'status'] as any)
        .where('title' as any, '=', title)
        .where('judge_id' as any, 'in', judgeIds as any)
        .executeTakeFirst() as ReviewRow | undefined

    // `notify()` de-duplicates likes and the fan-out types only, so every
    // other type is checked here first or a second run would repeat it.
    const notifyOnce = async (input: { userId: number, actorUserId: number | null, type: NotificationType, reviewId: number }): Promise<void> => {
      let query = db.selectFrom('user_notifications' as any)
        .select(['id'] as any)
        .where('user_id' as any, '=', input.userId)
        .where('type' as any, '=', input.type)
        .where('review_id' as any, '=', input.reviewId) as any
      query = input.actorUserId === null
        ? query.where('actor_user_id', 'is', null)
        : query.where('actor_user_id', '=', input.actorUserId)
      if (await query.executeTakeFirst())
        return
      await notify(input)
    }

    const made = { likes: 0, comments: 0, follows: 0, queued: 0, flags: 0 }

    // ── Likes ────────────────────────────────────────────────────────────
    for (const [title, likers] of LIKES) {
      const review = await findReview(title)
      if (!review || review.status !== 'published')
        continue

      for (const handle of likers) {
        const liker = userId(handle)
        if (liker === review.user_id)
          continue

        const existing = await db.selectFrom('judge_reviews_likes' as any)
          .select(['id'] as any)
          .where('judge_review_id' as any, '=', review.id)
          .where('user_id' as any, '=', liker)
          .executeTakeFirst()
        if (!existing) {
          await db.insertInto('judge_reviews_likes' as any)
            .values({ judge_review_id: review.id, user_id: liker } as any)
            .execute()
          made.likes++
        }

        if (review.user_id !== null)
          await notifyOnce({ userId: review.user_id, actorUserId: liker, type: 'like', reviewId: review.id })
      }
    }

    // ── Comments ─────────────────────────────────────────────────────────
    const commented = new Set<number>()
    for (const c of COMMENTS) {
      const review = await findReview(c.review)
      if (!review || review.status !== 'published')
        continue

      const author = userId(c.by)
      if (author === review.user_id)
        continue

      const existing = await db.selectFrom('review_comments' as any)
        .select(['id'] as any)
        .where('judge_review_id' as any, '=', review.id)
        .where('user_id' as any, '=', author)
        .where('body' as any, '=', c.body)
        .executeTakeFirst()
      if (!existing) {
        const now = new Date().toISOString()
        await db.insertInto('review_comments' as any).values({
          judge_review_id: review.id,
          user_id: author,
          body: c.body,
          anonymized: 0,
          status: 'published',
          uuid: crypto.randomUUID(),
          created_at: now,
          updated_at: now,
        } as any).execute()
        made.comments++
      }
      commented.add(review.id)

      if (review.user_id !== null)
        await notifyOnce({ userId: review.user_id, actorUserId: author, type: 'comment', reviewId: review.id })
    }
    for (const reviewId of commented)
      await recountReviewComments(reviewId)

    // ── Follows ──────────────────────────────────────────────────────────
    for (const [handle, judges] of FOLLOWS) {
      for (const name of judges) {
        const judgeId = await findFixtureJudgeId(name)
        if (!judgeId)
          continue

        const existing = await db.selectFrom('judge_follows' as any)
          .select(['id'] as any)
          .where('user_id' as any, '=', userId(handle))
          .where('judge_id' as any, '=', judgeId)
          .executeTakeFirst()
        if (!existing) {
          await db.insertInto('judge_follows' as any)
            .values({ user_id: userId(handle), judge_id: judgeId } as any)
            .execute()
          made.follows++
        }
      }
    }

    // ── Reviews that are not published ───────────────────────────────────
    for (const q of QUEUE) {
      const judgeId = await findFixtureJudgeId(q.judge)
      if (!judgeId)
        continue

      let review = await db.selectFrom('judge_reviews' as any)
        .select(['id', 'user_id', 'status'] as any)
        .where('judge_id' as any, '=', judgeId)
        .where('title' as any, '=', q.title)
        .executeTakeFirst() as ReviewRow | undefined

      if (!review) {
        const now = new Date().toISOString()
        try {
          await db.insertInto('judge_reviews' as any).values({
            title: q.title,
            content: q.content,
            rating: q.rating,
            type: q.type,
            status: q.status,
            comments: 0,
            judge_id: judgeId,
            user_id: userId(q.by),
            uuid: crypto.randomUUID(),
            created_at: now,
            updated_at: now,
          } as any).execute()
          made.queued++
        }
        catch {
          // The author already has a live review of this judge of their own.
          continue
        }

        review = await db.selectFrom('judge_reviews' as any)
          .select(['id', 'user_id', 'status'] as any)
          .where('judge_id' as any, '=', judgeId)
          .where('title' as any, '=', q.title)
          .executeTakeFirst() as ReviewRow | undefined
      }

      if (review && q.status === 'rejected')
        await notifyOnce({ userId: userId(q.by), actorUserId: null, type: 'rejected', reviewId: review.id })
    }

    // ── "Your review was approved" ───────────────────────────────────────
    for (const title of APPROVED) {
      const review = await findReview(title)
      if (review && review.status === 'published' && review.user_id !== null)
        await notifyOnce({ userId: review.user_id, actorUserId: null, type: 'approved', reviewId: review.id })
    }

    // ── An open flag for the moderators ──────────────────────────────────
    for (const f of FLAGS) {
      const review = await findReview(f.review)
      if (!review || review.user_id === userId(f.by))
        continue

      const existing = await db.selectFrom('review_flags' as any)
        .select(['id'] as any)
        .where('judge_review_id' as any, '=', review.id)
        .where('user_id' as any, '=', userId(f.by))
        .executeTakeFirst()
      if (existing)
        continue

      const now = new Date().toISOString()
      await db.insertInto('review_flags' as any).values({
        judge_review_id: review.id,
        user_id: userId(f.by),
        reason: f.reason,
        details: f.details,
        status: 'open',
        uuid: crypto.randomUUID(),
        created_at: now,
        updated_at: now,
      } as any).execute()
      made.flags++
    }

    console.log(`[DemoActivitySeeder] Added ${made.likes} likes, ${made.comments} comments, ${made.follows} follows, ${made.queued} unpublished reviews and ${made.flags} flags.`)
  }
}
