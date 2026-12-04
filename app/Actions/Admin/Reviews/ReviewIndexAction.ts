import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { request, response } from '@stacksjs/router'
import { maskAuthor } from '../../../Helpers/anonymityMask'
import { raw } from 'bun-query-builder'

/**
 * GET /api/admin/reviews — paginated review list with status filter.
 *
 * Unlike the public `LatestReviewsAction` (which hardcodes
 * `.where('status', 'published')`), this surfaces every status so the
 * moderation queue actually has something to moderate.
 *
 * Query:
 *   - status   : 'all' | 'pending' | 'published' | 'rejected' | 'removed',
 *                default 'all'
 *   - q        : substring matched against `title` OR `content`
 *   - page, perPage : 1-indexed, 25 default, max 100
 *
 * Returns each row hydrated with `{ judge: { id, name }, user: AdminAuthor | null }`
 * so the admin table can show "Review of <Judge> by <Author>" without
 * an extra client-side join.
 *
 * The author is MASKED when the review is anonymized (bench-review#56): this
 * endpoint used to hand out `{ id, name, email }` for every row regardless,
 * which made the moderation queue a bulk de-anonymization tool for anyone who
 * got into one admin account. Masked rows carry `author_ref` instead, so a
 * moderator can still tell that several anonymous reviews are the same person.
 * The real identity is one explicit, logged request away —
 * `RevealReviewAuthorAction`.
 */
// 'removed' included so a moderator can still find a taken-down review
// (bench-review#53). It is invisible to the public and to its author, but the
// whole point of a soft delete is that the people handling a threat report or
// a privacy removal can see what was taken down and when.
const VALID_STATUS = new Set(['all', 'pending', 'published', 'rejected', 'removed'])

export default new Action({
  name: 'Admin Review Index',
  description: 'Paginated review list for moderation',
  method: 'GET',
  async handle() {
    const statusInput = String(request.get?.('status') ?? 'all').toLowerCase()
    const status = VALID_STATUS.has(statusInput) ? statusInput : 'all'

    const q = String(request.get?.('q') ?? '').trim()

    const pageRaw = Number(request.get?.('page') ?? 1)
    const perPageRaw = Number(request.get?.('perPage') ?? 25)
    const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1
    const perPage = Math.min(100, Math.max(1, Number.isFinite(perPageRaw) ? Math.floor(perPageRaw) : 25))
    const offset = (page - 1) * perPage

    // Apply WHERE clauses BEFORE orderBy — bqb's SELECT builder emits
    // chained methods in call order, so orderBy-then-where produces
    // `... ORDER BY ... WHERE ...` which SQLite rejects. See
    // UserIndexAction for the same fix.
    let listQuery: any = db.selectFrom('judge_reviews')
      .selectAll()

    let countQuery: any = db.selectFrom('judge_reviews')
      // `raw(...)` COUNT: `db.fn.count` is undefined in this bqb version,
      // and a bare aggregate string no longer passes its guard. See
      // UserIndexAction for the same pattern.
      .select([raw('COUNT(*) as total')])

    if (status !== 'all') {
      listQuery = listQuery.where('status', '=', status)
      countQuery = countQuery.where('status', '=', status)
    }

    if (q.length > 0) {
      // `whereAny`, NOT `.where().orWhere()`.
      //
      // bqb appends OR flat, with no parenthesised group (` OR ${column}`), and
      // SQL binds AND tighter than OR. Combined with the status filter above,
      // `.where('title',…).orWhere('content',…)` emitted
      //
      //     WHERE status = ? AND title LIKE ? OR content LIKE ?
      //
      // which parses as `(status AND title) OR (content)` — so the status
      // filter was silently dropped for every row matching on content. A
      // moderator on the default Pending tab searching any common word got the
      // whole table back, already-published rows included, with `total`
      // inflated to match. Both queries were affected identically, so the count
      // agreed with the wrong rows and nothing looked out of place.
      //
      // whereAny emits ` AND (title LIKE ? OR content LIKE ?)` — parenthesised,
      // and parameterised via placeholders, unlike whereRaw which concatenates
      // a bare string and would make this an injection site.
      const like = `%${q}%`
      listQuery = listQuery.whereAny(['title', 'content'], 'like', like)
      countQuery = countQuery.whereAny(['title', 'content'], 'like', like)
    }

    listQuery = listQuery.orderBy('created_at', 'desc')

    const [rows, totalRow] = await Promise.all([
      listQuery.limit(perPage).offset(offset).execute(),
      countQuery.executeTakeFirst(),
    ])

    const reviewRows = rows as Array<any>
    const judgeIds = Array.from(new Set(reviewRows.map(r => r.judge_id).filter((id: any) => id != null))) as number[]
    const userIds = Array.from(new Set(reviewRows.map(r => r.user_id).filter((id: any) => id != null))) as number[]

    const [judges, users] = await Promise.all([
      judgeIds.length === 0
        ? Promise.resolve([] as any[])
        : db.selectFrom('judges').select(['id', 'name']).where('id', 'in', judgeIds as any).execute(),
      userIds.length === 0
        ? Promise.resolve([] as any[])
        : db.selectFrom('users').select(['id', 'name', 'email']).where('id', 'in', userIds as any).execute(),
    ])

    const judgeById = new Map<number, any>()
    for (const j of judges as any[]) judgeById.set(j.id, j)
    const userById = new Map<number, any>()
    for (const u of users as any[]) userById.set(u.id, u)

    // Bulk like-count over the visible page. Reuses the same pivot
    // the public-feed helper reads from, but skips the liked-by-me
    // half — admins moderating don't need their own reaction state
    // surfaced in the queue.
    const reviewIdsForCount = reviewRows.map(r => Number(r.id)).filter(Number.isFinite)
    const likesByReview = new Map<number, number>()
    if (reviewIdsForCount.length > 0) {
      // See app/Helpers/reviewLikes.ts:hydrateLikeData for why COUNT(*)
      // goes in as a `raw(...)` fragment, not a `sql` tagged template.
      const countRows = await (db.selectFrom('judge_reviews_likes') as any)
        .select(['judge_review_id', raw('COUNT(*) as c')])
        .where('judge_review_id', 'in', reviewIdsForCount as any)
        .groupBy('judge_review_id')
        .execute() as Array<{ judge_review_id: number, c: number | string }>
      for (const row of countRows)
        likesByReview.set(Number(row.judge_review_id), Number(row.c))
    }

    // Judge right-of-reply: bulk-fetch the official response per visible
    // review so each moderation row can show + edit it. Defensive try/catch
    // so a pre-migrate environment (no judge_responses table) just shows none.
    const responseByReview = new Map<number, string>()
    if (reviewIdsForCount.length > 0) {
      try {
        const respRows = await db.selectFrom('judge_responses')
          .select(['judge_review_id', 'body'])
          .where('judge_review_id', 'in', reviewIdsForCount as any)
          .execute() as Array<{ judge_review_id: number, body: string }>
        for (const row of respRows)
          responseByReview.set(Number(row.judge_review_id), row.body)
      }
      catch {
        // judge_responses not migrated yet — no responses to surface.
      }
    }

    // Open flags per review. A moderator working the queue could not see
    // that a review had been reported at all — flags lived on their own
    // page, so deciding whether to publish something meant knowing to go
    // and look. The count rides along with the row that the decision is
    // made on (bench-review#51).
    const openFlagsByReview = new Map<number, number>()
    if (reviewIdsForCount.length > 0) {
      try {
        const flagRows = await (db.selectFrom('review_flags') as any)
          .select(['judge_review_id', raw('COUNT(*) as c')])
          .where('judge_review_id', 'in', reviewIdsForCount as any)
          .where('status', '=', 'open')
          .groupBy('judge_review_id')
          .execute() as Array<{ judge_review_id: number, c: number | string }>
        for (const row of flagRows)
          openFlagsByReview.set(Number(row.judge_review_id), Number(row.c))
      }
      catch {
        // review_flags not migrated yet — no counts to surface.
      }
    }

    // Photos, so a moderator can see what they are approving.
    //
    // Images are the highest-risk content this site accepts — a face, a
    // document, an address — and the queue rendered none of them, so every
    // publish decision about a review with photos was made blind. Thumbnails
    // only: the card and full sizes are a click away on the article itself.
    // Defensive try/catch to match the judge_responses block below it; a
    // pre-migrate environment should show no photos, not a 500.
    const photosByReview = new Map<number, Array<{ id: number, thumb_url: string | null, full_url: string | null }>>()
    if (reviewIdsForCount.length > 0) {
      try {
        const photoRows = await db.selectFrom('review_photos')
          .select(['id', 'judge_review_id', 'thumb_url', 'full_url', 'order_index'])
          .where('judge_review_id', 'in', reviewIdsForCount as any)
          .orderBy('order_index', 'asc')
          .execute() as Array<{ id: number, judge_review_id: number, thumb_url: string | null, full_url: string | null }>
        for (const row of photoRows) {
          const key = Number(row.judge_review_id)
          const list = photosByReview.get(key) ?? []
          list.push({ id: Number(row.id), thumb_url: row.thumb_url, full_url: row.full_url })
          photosByReview.set(key, list)
        }
      }
      catch {
        // review_photos not migrated yet — no photos to surface.
      }
    }

    const hydrated = reviewRows.map((r) => {
      const j = r.judge_id != null ? judgeById.get(r.judge_id) : null
      const u = r.user_id != null ? userById.get(r.user_id) : null
      return {
        id: r.id,
        title: r.title,
        content: r.content,
        rating: r.rating,
        status: r.status,
        type: r.type,
        likes: likesByReview.get(Number(r.id)) ?? 0,
        comments: r.comments,
        created_at: r.created_at,
        updated_at: r.updated_at,
        judge: j ? { id: j.id, name: j.name } : { id: r.judge_id, name: '(unknown judge)' },
        user: maskAuthor(r as any, u),
        response: responseByReview.get(Number(r.id)) ?? null,
        photos: photosByReview.get(Number(r.id)) ?? [],
        open_flags: openFlagsByReview.get(Number(r.id)) ?? 0,
      }
    })

    return response.json({
      reviews: hydrated,
      total: Number((totalRow as any)?.total ?? 0),
      page,
      perPage,
      status,
    })
  },
})
