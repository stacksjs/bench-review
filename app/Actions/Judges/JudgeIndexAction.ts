import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { request, response } from '@stacksjs/router'
import { safeCourtImageUrl, safeJudgeImageUrl } from '../../Helpers/safeImageUrl'

/**
 * GET /api/judges — list judges with their courthouse hydrated.
 *
 * The SPA (JudgeDirectory.stx, ReviewJudgeSearch.stx, home.stx
 * featured strip) reads from this. The seed data in
 * `database/seeders/JudgeSeeder.ts` is what populates the table.
 *
 * ── One joined query, not two whole tables (bench-review#56) ────────────────
 * This used to run `Judge.all()` + `CourtHouse.all()` and stitch them in a
 * Map: every request hydrated ~2,740 judge and ~200 courthouse ORM model
 * instances to emit a plain array, on an unauthenticated route. It is now a
 * single `LEFT JOIN` selecting only the nine columns the payload uses, which
 * is the same answer at a fraction of the work. (The old comment claiming the
 * ORM has no `.leftJoin()` was wrong — `HomeHighlightsAction` already used it.)
 *
 * ── What is deliberately NOT fixed here ─────────────────────────────────────
 * The response is still the WHOLE directory, because the client is built
 * around that: eight components read `useStore('judges').judges()` and derive
 * from it — the directory's own filter and pagination, the category counts,
 * the courthouse pages, the review form's picker, and a single-judge lookup
 * that does `.find()` over the array. Capping the rows here would silently
 * truncate all of them.
 *
 * Moving them to server-side pagination is the right end state and is a
 * frontend change, not a security fix, so it is not bundled into this one.
 * The guard below is what stands in until then: a ceiling that cannot be
 * exceeded silently.
 */

/**
 * Hard ceiling on rows returned. Set far above the current directory (~2,740)
 * so it never truncates in practice — it exists so that an unbounded `SELECT`
 * cannot quietly become the thing that falls over as the CourtListener import
 * grows. Hitting it is a bug report, not a limit to tune, which is why it
 * shouts.
 */
const MAX_ROWS = 10000

interface JudgeRow {
  id: number
  uuid: string | null
  name: string | null
  image_url: string | null
  practice_area: string | null
  court_id: number | null
  court_name: string | null
  court_city: string | null
  court_state: string | null
  court_image: string | null
}

export default new Action({
  name: 'Judge Index',
  description: 'List judges with their courthouse',
  method: 'GET',
  async handle() {
    const query = (request.query ?? {}) as Record<string, string | undefined>
    const rawPage = query.page

    const rows = await (db.selectFrom('judges') as any)
      .leftJoin('court_houses' as any, 'court_houses.id', '=', 'judges.court_house_id')
      .select([
        'judges.id as id',
        'judges.uuid as uuid',
        'judges.name as name',
        'judges.image_url as image_url',
        'judges.practice_area as practice_area',
        'court_houses.id as court_id',
        'court_houses.name as court_name',
        'court_houses.city as court_city',
        'court_houses.state as court_state',
        'court_houses.image as court_image',
      ])
      .limit(MAX_ROWS)
      .execute() as JudgeRow[]

    if (rows.length >= MAX_ROWS)
      console.warn(`[judges.index] hit the ${MAX_ROWS}-row ceiling — the directory is now truncated and needs server-side pagination.`)

    const enriched = rows.map(r => ({
      id: r.id,
      uuid: r.uuid,
      name: r.name,
      // Shape matches `~/resources/types.Judge` — `photo`, `location`,
      // `court.{id,name,image}` — so existing components can drop the
      // static `sample.ts` import and consume this without other changes.
      photo: safeJudgeImageUrl(r.image_url, r.name),
      // Joined with ', ' only when BOTH halves exist. The previous expression
      // concatenated unconditionally, so a courthouse with a state and no
      // city — which is most of the federal appellate courts in the import —
      // rendered as ", OR".
      location: [r.court_city, r.court_state].filter(Boolean).join(', '),
      // Practice-area category for the /reviews "Explore Categories"
      // sidebar. Null means unclassified; the sidebar shows counts
      // only for non-null values.
      practice_area: r.practice_area ?? null,
      court: r.court_id != null
        ? { id: r.court_id, name: r.court_name, image: safeCourtImageUrl(r.court_image) }
        : { id: null, name: 'Unknown court', image: null },
    }))

    // Backwards-compatible default: callers that omit `?page=` still get the
    // full flat array. Directory views pass `?page=1&per_page=12` to pull ~4 KB
    // instead of ~890 KB on initial render.
    if (!rawPage)
      return response.json(enriched)

    const stateByJudgeId = new Map<number, string>()
    for (const r of rows) {
      if (r.court_state) stateByJudgeId.set(r.id, r.court_state.toUpperCase())
    }

    const page = Math.max(1, Number.parseInt(rawPage, 10) || 1)
    const perPage = Math.min(48, Math.max(1, Number.parseInt(query.per_page ?? '12', 10) || 12))
    const practiceFilter = (query.practice_area ?? 'all').trim().toLowerCase()
    const stateFilter = (query.state ?? 'all').trim().toUpperCase()
    const ratingFilter = (query.rating ?? 'all').trim()
    const hasReviewsFilter = (query.has_reviews ?? 'all').trim().toLowerCase()
    const search = (query.q ?? '').trim().toLowerCase()

    // Hydrate published review counts + averages in one lightweight aggregate
    // so rating & activity filters work accurately on paginated requests.
    const reviewAggs = await (db.selectFrom('judge_reviews') as any)
      .select(['judge_id', 'rating'])
      .where('status', '=', 'published')
      .execute() as Array<{ judge_id: number | null, rating: number | null }>

    const aggByJudge = new Map<number, { count: number, sum: number, rated: number }>()
    for (const r of reviewAggs) {
      if (r.judge_id == null) continue
      const cur = aggByJudge.get(r.judge_id) ?? { count: 0, sum: 0, rated: 0 }
      cur.count++
      if (typeof r.rating === 'number' && r.rating > 0) {
        cur.sum += r.rating
        cur.rated++
      }
      aggByJudge.set(r.judge_id, cur)
    }

    const counts: Record<string, number> = { all: 0, criminal: 0, civil: 0, family: 0, probate: 0, appellate: 0, bankruptcy: 0, other: 0 }
    const stateSet = new Set<string>()
    for (const j of enriched) {
      counts.all++
      const pa = (j.practice_area ?? '').toLowerCase()
      if (pa in counts) counts[pa]++
      const st = stateByJudgeId.get(j.id) ?? ''
      if (st.length === 2) stateSet.add(st)
    }

    let filtered = enriched.map((j) => {
      const agg = aggByJudge.get(j.id)
      const reviewCount = agg?.count ?? 0
      const rating = agg && agg.rated > 0 ? Number((agg.sum / agg.rated).toFixed(2)) : 0
      return { ...j, reviewCount, rating }
    })

    if (practiceFilter && practiceFilter !== 'all')
      filtered = filtered.filter(j => (j.practice_area ?? '').toLowerCase() === practiceFilter)
    if (stateFilter && stateFilter !== 'ALL')
      filtered = filtered.filter(j => (stateByJudgeId.get(j.id) ?? '') === stateFilter)
    if (ratingFilter && ratingFilter !== 'all') {
      const minRating = Number(ratingFilter)
      if (Number.isFinite(minRating))
        filtered = filtered.filter(j => j.rating >= minRating)
    }
    if (hasReviewsFilter === 'with')
      filtered = filtered.filter(j => j.reviewCount > 0)
    else if (hasReviewsFilter === 'without')
      filtered = filtered.filter(j => j.reviewCount === 0)
    if (search) {
      filtered = filtered.filter(j =>
        (j.name ?? '').toLowerCase().includes(search)
        || (j.court.name ?? '').toLowerCase().includes(search)
        || j.location.toLowerCase().includes(search),
      )
    }

    const total = filtered.length
    const lastPage = Math.max(1, Math.ceil(total / perPage))
    const safePage = Math.min(page, lastPage)
    const start = (safePage - 1) * perPage

    return response.json({
      data: filtered.slice(start, start + perPage),
      total,
      page: safePage,
      per_page: perPage,
      last_page: lastPage,
      counts,
      states: Array.from(stateSet).sort(),
    })
  },
})
