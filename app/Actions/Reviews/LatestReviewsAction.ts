import { Action } from '@stacksjs/actions'
import { Auth } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { request, response } from '@stacksjs/router'
import { attachJudgeContext } from '../../Helpers/judgeContext'
import { hydrateCommentCounts } from '../../Helpers/reviewComments'
import { hydrateLikeData } from '../../Helpers/reviewLikes'
import { buildPaginatorMeta, resolvePaginatorArgs } from '../../Helpers/paginate'
import { attachReviewers, toPublicReviewRow } from '../../Helpers/reviewerLabel'
import { fetchReviewsByIds, rankByHelpful, resolveReviewSort } from '../../Helpers/reviewSort'
import { raw } from 'bun-query-builder'

/**
 * GET /api/reviews — latest published reviews across all judges.
 *
 * Two response shapes, selected by the query string:
 *
 *   - DEFAULT (no `?limit`) → canonical paginator
 *     (`{ data, current_page, per_page, total, last_page,
 *     has_more_pages, ... }`). Defaults to page 1, per_page 20 when those
 *     params are absent, and respects `?page` / `?per_page` when sent.
 *     The public `/reviews` feed reads this form (`reviews` store
 *     `goToFeedPage`) for numbered pagination. Accepts an optional
 *     `?category=<practice_area>` to scope the page to one practice area
 *     (resolved via the judges table).
 *   - `?limit=N`            → raw array of the newest N (capped at 20).
 *     The home page strip and the court page read this form
 *     (`reviews` store `fetchLatest`). Opt-in via `?limit` only.
 *
 * Both shapes accept `?sort=recent` (default) or `?sort=helpful`, which
 * ranks by "helpful" marks across the entire scope before the page is
 * cut — see `app/Helpers/reviewSort.ts`.
 *
 * Published only — pending/rejected stay invisible to the public.
 * Hydrates `liked_by_me` per row when the request carries auth so the
 * cards paint the filled "helpful" state on first paint without a
 * follow-up round-trip.
 *
 * NOTE on the backend path: we go through `db.selectFrom` + the
 * `buildPaginatorMeta` shim rather than `JudgeReview.paginate()` because
 * bun-query-builder's `.paginate()` throws a parameter-binding error
 * ("SQLite query expected N values, received N-1") the moment a WHERE
 * clause is present — and this query always filters `status='published'`.
 * See `app/Helpers/paginate.ts` for the umbrella context.
 */
const MAX_LIMIT = 20
const DEFAULT_LIMIT = 6

export default new Action({
  name: 'Latest Reviews',
  description: 'Latest published reviews across all judges',
  method: 'GET',
  async handle() {
    // Resolve the viewer once. Every public response strips the raw
    // user_id (de-anonymization guard, see toPublicReviewRow) and carries
    // is_mine instead.

    // One users query per page, not one per row.
    const loadUsers = async (ids: number[]): Promise<Array<{ id?: number, name?: string | null, role_label?: string | null }>> =>
      await ((db.selectFrom('users') as any)
        .select(['id', 'name', 'role_label'])
        .where('id', 'in', ids)
        .execute() as Promise<Array<{ id?: number, name?: string | null, role_label?: string | null }>>)

    const me = await Auth.user().catch(() => null)
    const viewerId = (me as any)?.id ?? null

    // Shared by both response shapes below.
    const sort = resolveReviewSort()

    // Optional courthouse scope (used by /court-houses/:id/reviews).
    const rawCourtId = Number(request.query?.court_house_id ?? request.get?.('court_house_id') ?? 0)
    const courtHouseId = Number.isInteger(rawCourtId) && rawCourtId > 0 ? rawCourtId : 0

    // The canonical paginator is the DEFAULT response. Only the explicit
    // ?limit form returns the legacy raw array (home/court strips). This
    // way hitting /api/reviews with no params still yields a sensible
    // page — page 1, per_page 20 — rather than requiring the client to
    // always send page/per_page.
    const hasLimit = (request.query?.limit ?? request.get?.('limit')) != null
    if (!hasLimit) {
      const { perPage, page, offset } = resolvePaginatorArgs({ defaultPerPage: 20 })

      // Optional server-side practice-area and/or courthouse filter.
      // Reviews don't carry practice_area or court_house_id — both live on
      // the judge — so resolve matching judge ids first, then scope reviews.
      const category = String(request.query?.category ?? request.get?.('category') ?? '').trim()
      let judgeIds: number[] | null = null
      if (category || courtHouseId) {
        let jq = (db.selectFrom('judges') as any).select(['id'])
        if (category)
          jq = jq.where('practice_area', '=', category)
        if (courtHouseId)
          jq = jq.where('court_house_id', '=', courtHouseId)
        const jrows = await jq.execute() as Array<{ id: number | string }>
        judgeIds = jrows.map(r => Number(r.id))
        // No matching judges → empty page (skip IN () query).
        if (judgeIds.length === 0)
          return response.json(buildPaginatorMeta([], 0, page, perPage))
      }

      // `?sort=helpful` ranks the WHOLE scope by like count before the
      // page is cut. Sorting the fetched page instead would mean the
      // site's most-helpful review never reaches page 1 unless it also
      // happened to be recent — see app/Helpers/reviewSort.ts for why
      // this can't just be a different orderBy.
      let rows: Array<Record<string, any>>
      let total: number

      if (sort === 'helpful') {
        // The candidate query doubles as the count, so this path costs
        // the same two queries as the date path plus one grouped count
        // over the pivot — not one query per row.
        let candidateQ = (db.selectFrom('judge_reviews') as any)
          .select(['id', 'created_at'])
          .where('status', '=', 'published')
        if (judgeIds)
          candidateQ = candidateQ.where('judge_id', 'in', judgeIds)
        const candidates = await candidateQ.execute() as Array<{ id: number, created_at?: string | null }>
        total = candidates.length
        const ranked = await rankByHelpful(candidates)
        rows = await fetchReviewsByIds(ranked.slice(offset, offset + perPage))
      }
      else {
        let countQ = (db.selectFrom('judge_reviews') as any)
          .select([raw('COUNT(*) as c')])
          .where('status', '=', 'published')
        if (judgeIds)
          countQ = countQ.where('judge_id', 'in', judgeIds)
        const countRow = await countQ.executeTakeFirst() as { c: number | string } | undefined
        total = Number(countRow?.c ?? 0)

        let dataQ = (db.selectFrom('judge_reviews') as any)
          .selectAll()
          .where('status', '=', 'published')
        if (judgeIds)
          dataQ = dataQ.where('judge_id', 'in', judgeIds)
        rows = await dataQ
          .orderBy('created_at', 'desc')
          .limit(perPage)
          .offset(offset)
          .execute() as Array<Record<string, any>>
      }

      const hydrated = await hydrateCommentCounts(await hydrateLikeData(rows ?? []))
      const withReviewer = await attachReviewers(hydrated, loadUsers)
      // Courthouse + jurisdiction alongside the name: the feed is where two
      // same-name judges are least distinguishable (bench-review#50).
      const withJudge = await attachJudgeContext(withReviewer)
      const publicRows = withJudge.map(r => toPublicReviewRow(r, viewerId))
      return response.json(buildPaginatorMeta(publicRows, total, page, perPage))
    }

    // Legacy capped-array path (home/court strips).
    const limitRaw = request.query?.limit ?? request.get?.('limit')
    const parsed = Number(limitRaw)
    const limit = Number.isFinite(parsed) && parsed > 0
      ? Math.min(parsed, MAX_LIMIT)
      : DEFAULT_LIMIT

    // Optional courthouse filter on the capped-array path too.
    let courtJudgeIds: number[] | null = null
    if (courtHouseId) {
      const jrows = await (db.selectFrom('judges') as any)
        .select(['id'])
        .where('court_house_id', '=', courtHouseId)
        .execute() as Array<{ id: number | string }>
      courtJudgeIds = jrows.map(r => Number(r.id))
      if (courtJudgeIds.length === 0)
        return response.json([])
    }

    // The strips honour ?sort= too: a param that silently does nothing on
    // one response shape is worse than no param at all.
    let rows: Array<Record<string, any>>
    if (sort === 'helpful') {
      let candidateQ = (db.selectFrom('judge_reviews') as any)
        .select(['id', 'created_at'])
        .where('status', '=', 'published')
      if (courtJudgeIds)
        candidateQ = candidateQ.where('judge_id', 'in', courtJudgeIds)
      const candidates = await candidateQ.execute() as Array<{ id: number, created_at?: string | null }>
      const ranked = await rankByHelpful(candidates)
      rows = await fetchReviewsByIds(ranked.slice(0, limit))
    }
    else if (courtJudgeIds) {
      rows = await (db.selectFrom('judge_reviews') as any)
        .selectAll()
        .where('status', '=', 'published')
        .where('judge_id', 'in', courtJudgeIds)
        .orderBy('created_at', 'desc')
        .limit(limit)
        .execute() as Array<Record<string, any>>
    }
    else {
      rows = await JudgeReview.where('status', 'published')
        .orderBy('created_at', 'desc')
        .limit(limit)
        .get()
    }

    const hydrated = await hydrateCommentCounts(await hydrateLikeData(rows ?? []))
    const withReviewer = await attachReviewers(hydrated, loadUsers)
    const withJudge = await attachJudgeContext(withReviewer)
    const publicRows = withJudge.map(r => toPublicReviewRow(r, viewerId))
    return response.json(publicRows)
  },
})
