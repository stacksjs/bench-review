import { batch, defineStore, derived, state, useStore } from '@stacksjs/stx'

export interface JudgeReviewRow {
  id: number
  uuid?: string | null
  title: string
  content: string
  rating: number
  likes?: number
  comments?: number
  type?: string
  status?: string
  judge_id: number
  // `user_id` is NOT sent on public review endpoints anymore (it leaked
  // a de-anonymization vector — see app/Helpers/reviewerLabel.toPublicReviewRow).
  // The server sends `is_mine` instead: true when the authenticated viewer
  // authored this row. Use that for "my review" UX, never user_id.
  user_id?: number | null
  is_mine?: boolean
  created_at?: string | null
  updated_at?: string | null
  // Server-hydrated when the request carried an auth token. Drives
  // the "people find this helpful" button's filled/empty state on
  // hard reload of an article page. Anonymous reads come back false
  // and the UI prompts to sign in on first click.
  liked_by_me?: boolean
}

export interface LikeResult {
  ok: boolean
  liked?: boolean
  likes?: number
  error?: string
}

/** Rating aggregates over ALL published reviews for a judge — computed
 *  server-side so the profile summary stays correct regardless of how
 *  many list pages have been loaded into the in-memory slice. */
export interface JudgeRatingSummary {
  total: number
  average: number
  distribution: Array<{ stars: number, count: number, percentage: number }>
}

/** Pagination cursor + rating summary for one judge's review list. */
export interface JudgeReviewMeta {
  current_page: number
  last_page: number
  total: number
  has_more: boolean
  summary: JudgeRatingSummary
}

export interface SubmitReviewPayload {
  judge_id: number
  title: string
  content: string
  rating: number
  type?: 'positive' | 'negative' | 'neutral'
  // bench-review#36 — when true, public surfaces render the author
  // as "Anonymous <role_label>" instead of their real name.
  anonymized?: boolean
}

export interface SubmitResult {
  ok: boolean
  error?: string
  errors?: Record<string, string>
  review?: JudgeReviewRow
}

/**
 * Reviews store — lazy by design.
 *
 * Three independent slices feed three independent UI shapes:
 *
 *   `latest`           — flat list for the home page strip
 *   `byJudge[judgeId]` — keyed cache for judge detail pages
 *   loading flags      — per-slice so spinners don't flash on cached hits
 *
 * Nothing eager-loads. Each component calls the matching fetcher in
 * `onMount` and the empty-state UI carries the page until data arrives.
 * `submit()` writes through and (best-effort) appends to the in-memory
 * caches so the SPA doesn't need a round-trip to reflect the new row —
 * even though the row is `status=pending` and won't surface to other
 * sessions until moderated.
 */
defineStore('reviews', () => {
  const latest = state<JudgeReviewRow[]>([])
  const byJudge = state<Record<number, JudgeReviewRow[]>>({})
  const byCourt = state<Record<number, JudgeReviewRow[]>>({})
  const loadingLatest = state<boolean>(false)
  const loadingByJudge = state<Record<number, boolean>>({})
  const loadingByCourt = state<Record<number, boolean>>({})
  const submitting = state<boolean>(false)

  // Single-review slice. The article page fetches one row at a time
  // through `fetchById`, and the page reads `current()` to render.
  // `currentNotFound` is sticky across the request lifecycle so the
  // page can show a 404 state without racing the loading flag.
  const current = state<(JudgeReviewRow & { judge?: { id: number, name: string, court?: string | null, image_url?: string | null } | null }) | null>(null)
  const loadingCurrent = state<boolean>(false)
  const currentNotFound = state<boolean>(false)
  // Whether the last single-review fetch FAILED, as distinct from the review
  // not existing. Kept separate from `loadError` (which the feed and the
  // directories share) so an article failure cannot surface as a feed error
  // or the other way round. Without it a 5xx left ArticleView rendering
  // nothing at all: `current` stays null, `currentNotFound` stays false, and
  // every one of the view's branches is false — a blank page with a healthy
  // console, which is exactly what bench-review#57 reported.
  const currentError = state<string>('')

  // Public `/reviews` feed slice. Paginated server-side via load-more.
  // Kept SEPARATE from `latest` on purpose: `latest` is read as a
  // fixed-size array by the home strip (slice 0,3) and the court page
  // (slice 0,5), so the feed's growing accumulator must not bleed into
  // those capped views. The feed is the only unbounded cross-judge
  // surface, hence the only one that truly needs server pagination.
  // Whether the last public fetch failed. Without this a down API is
  // indistinguishable from an empty site: both leave the list empty and
  // loading false, and the view renders "No reviews yet. Be the first to
  // write one." -- which tells a visitor something untrue about the content.
  // Components read it to show a retry instead of an empty state.
  const loadError = state<string>('')

  const feed = state<JudgeReviewRow[]>([])
  const feedPage = state<number>(1)
  // Sort order for the public feed: 'recent' (newest first) or 'helpful'
  // (most helpful marks first). Server-side, like the category filter and
  // for the same reason: ranking only the current page would mean the most
  // helpful review on the site never appears on page 1 unless it also
  // happened to be recent.
  const feedSort = state<string>('recent')
  const feedLastPage = state<number>(1)
  const feedTotal = state<number>(0)
  const loadingFeed = state<boolean>(false)
  // Supersede in-flight feed requests: rapid page clicks AND a category
  // change mid-fetch must not race (last call wins). Mirrors the
  // AbortController pattern in judges.ts searchJudges.
  let feedAbort: AbortController | null = null

  // Per-judge pagination cursor + rating summary. `byJudge` holds the
  // CURRENT page's rows (replaced on every page change); `byJudgeMeta`
  // holds the page cursor and the server-computed rating aggregates (so
  // the average + distribution reflect every published review, not just
  // the rows on the current page).
  const byJudgeMeta = state<Record<number, JudgeReviewMeta>>({})

  // Sort order for the judge profile's review list. One signal rather than
  // a per-judge map: only one profile is on screen at a time, and resetting
  // to 'recent' when the visitor moves to another judge is the behaviour
  // they expect anyway.
  const judgeSort = state<string>('recent')

  async function fetchLatest(limit = 6): Promise<void> {
    loadingLatest.set(true)
    loadError.set('')
    try {
      const res = await useStore('auth').authFetch(`/api/reviews?limit=${limit}`)
      if (!res.ok) {
        loadError.set('Could not load reviews.')
        return
      }
      const data = await res.json() as JudgeReviewRow[]
      latest.set(Array.isArray(data) ? data : [])
    }
    catch (err) {
      console.error('[reviews] fetchLatest failed:', err)
      loadError.set('Could not reach the server.')
    }
    finally {
      loadingLatest.set(false)
    }
  }

  async function fetchByCourtHouse(courtHouseId: number, limit = 10): Promise<void> {
    if (!Number.isInteger(courtHouseId) || courtHouseId <= 0) return
    loadingByCourt.set({ ...loadingByCourt(), [courtHouseId]: true })
    try {
      const res = await useStore('auth').authFetch(`/api/reviews?court_house_id=${courtHouseId}&limit=${limit}`)
      if (!res.ok) return
      const data = await res.json() as JudgeReviewRow[]
      byCourt.set({ ...byCourt(), [courtHouseId]: Array.isArray(data) ? data : [] })
    }
    catch (err) {
      console.error('[reviews] fetchByCourtHouse failed:', err)
    }
    finally {
      loadingByCourt.set({ ...loadingByCourt(), [courtHouseId]: false })
    }
  }

  function reviewsForCourt(courtHouseId: number): JudgeReviewRow[] {
    return byCourt()[courtHouseId] ?? []
  }

  function isLoadingCourt(courtHouseId: number): boolean {
    return Boolean(loadingByCourt()[courtHouseId])
  }

  // Feed: fetch ONE page and REPLACE the slice (true numbered
  // pagination, not load-more). Reads the active practice-area category
  // from the judges store and filters server-side via `?category=` so
  // page sizes stay consistent — client-side filtering on top of a
  // server page would yield variable/empty pages. Sending `page` /
  // `per_page` makes LatestReviewsAction return the canonical paginator
  // instead of the raw array the `?limit=` form (home/court) still gets.
  async function goToFeedPage(page = 1, perPage = 20): Promise<void> {
    // Cancel any previous in-flight page/category request first.
    if (feedAbort)
      feedAbort.abort()
    const controller = new AbortController()
    feedAbort = controller
    loadingFeed.set(true)
    loadError.set('')
    try {
      const cat = useStore('judges').activeCategory()
      const catParam = cat ? `&category=${encodeURIComponent(cat)}` : ''
      const sortParam = `&sort=${encodeURIComponent(feedSort())}`
      const res = await useStore('auth').authFetch(`/api/reviews?page=${page}&per_page=${perPage}${catParam}${sortParam}`, { signal: controller.signal })
      // Bail if not ok, or if a newer request superseded this one. Only the
      // still-current request may report an error -- a superseded one failing
      // says nothing about the page the user is now looking at.
      if (!res.ok) {
        if (feedAbort === controller) loadError.set('Could not load reviews.')
        return
      }
      if (feedAbort !== controller) return
      const json = await res.json() as { data?: JudgeReviewRow[], current_page?: number, last_page?: number, total?: number }
      if (feedAbort !== controller) return
      feed.set(Array.isArray(json?.data) ? json.data : [])
      feedPage.set(Number(json?.current_page ?? page))
      feedLastPage.set(Math.max(1, Number(json?.last_page ?? 1)))
      feedTotal.set(Number(json?.total ?? 0))
    }
    catch (err) {
      // Aborts are expected when a newer request supersedes this one.
      if ((err as { name?: string })?.name === 'AbortError') return
      console.error('[reviews] goToFeedPage failed:', err)
      if (feedAbort === controller) loadError.set('Could not reach the server.')
    }
    finally {
      // Only the still-active request owns the loading flag — a
      // superseded request must not flip it off under the new one.
      if (feedAbort === controller) {
        feedAbort = null
        loadingFeed.set(false)
      }
    }
  }

  // Convenience: (re)load the first page. Used on mount and whenever the
  // category filter changes (CategoriesList calls this after toggling).
  function fetchFeed(perPage = 20): Promise<void> {
    return goToFeedPage(1, perPage)
  }

  // Switch the feed's sort order and jump back to page 1. Staying on the
  // current page would be meaningless — page 4 of "recent" and page 4 of
  // "helpful" have nothing to do with each other.
  function setFeedSort(next: string, perPage = 20): Promise<void> {
    const value = next === 'helpful' ? 'helpful' : 'recent'
    if (feedSort() === value)
      return Promise.resolve()
    feedSort.set(value)
    return goToFeedPage(1, perPage)
  }

  async function fetchById(id: number): Promise<void> {
    batch(() => {
      current.set(null)
      currentNotFound.set(false)
      currentError.set('')
      loadingCurrent.set(true)
    })
    try {
      const res = await useStore('auth').authFetch(`/api/reviews/${id}`)
      if (res.status === 404) {
        batch(() => {
          currentNotFound.set(true)
          loadingCurrent.set(false)
        })
        return
      }
      if (!res.ok) {
        batch(() => {
          currentError.set('We could not load this review.')
          loadingCurrent.set(false)
        })
        return
      }
      const data = await res.json() as JudgeReviewRow & { judge?: any }
      batch(() => {
        current.set(data)
        loadingCurrent.set(false)
      })
    }
    catch (err) {
      console.error('[reviews] fetchById failed:', err)
      batch(() => {
        currentError.set('Could not reach the server.')
        loadingCurrent.set(false)
      })
    }
  }

  // Fetch ONE page of a judge's reviews and REPLACE the slice (true
  // numbered pagination). The server `summary` carries rating
  // aggregates over ALL published reviews, so the profile header stays
  // correct regardless of which page is shown.
  async function fetchByJudge(judgeId: number, page = 1, perPage = 20): Promise<void> {
    // Mark this judge as in-flight without overwriting other judges'
    // load state — multiple panels can request different judges in
    // parallel without flickering each other's spinners.
    loadingByJudge.set({ ...loadingByJudge(), [judgeId]: true })
    try {
      const url = `/api/judges/${judgeId}/reviews?page=${page}&per_page=${perPage}&sort=${encodeURIComponent(judgeSort())}`
      const res = await useStore('auth').authFetch(url)
      if (!res.ok) return
      // bench-review#28 — endpoint returns the canonical paginator
      // (`{ data, current_page, total, ... }`) plus a `summary` block of
      // rating aggregates (#pagination). The Array.isArray fallback keeps
      // us safe if the endpoint shape ever regresses to a raw array.
      const json = await res.json() as { data?: JudgeReviewRow[], current_page?: number, last_page?: number, total?: number, summary?: JudgeRatingSummary } | JudgeReviewRow[]
      const rows = Array.isArray(json) ? json : (json?.data ?? [])
      byJudge.set({ ...byJudge(), [judgeId]: rows })

      if (!Array.isArray(json)) {
        const lastPage = Math.max(1, Number(json?.last_page ?? 1))
        const curPage = Math.max(1, Number(json?.current_page ?? page))
        const total = Number(json?.total ?? 0)
        const summary: JudgeRatingSummary = json?.summary ?? { total, average: 0, distribution: [] }
        byJudgeMeta.set({
          ...byJudgeMeta(),
          [judgeId]: {
            current_page: curPage,
            last_page: lastPage,
            total: Number(total || summary.total || 0),
            has_more: curPage < lastPage,
            summary,
          },
        })
      }
    }
    catch (err) {
      console.error(`[reviews] fetchByJudge(${judgeId}) failed:`, err)
    }
    finally {
      const next = { ...loadingByJudge() }
      delete next[judgeId]
      loadingByJudge.set(next)
    }
  }

  // Switch the judge list's sort order and reload from page 1 (same
  // reasoning as setFeedSort: page N does not survive a re-ranking).
  function setJudgeSort(judgeId: number, next: string, perPage = 20): Promise<void> {
    const value = next === 'helpful' ? 'helpful' : 'recent'
    if (judgeSort() === value)
      return Promise.resolve()
    judgeSort.set(value)
    return fetchByJudge(judgeId, 1, perPage)
  }

  function judgeMeta(judgeId: number): JudgeReviewMeta | null {
    return byJudgeMeta()[judgeId] ?? null
  }

  /**
   * Server-side compose-draft autosave (bench-review#26).
   *
   * Three thin wrappers around /api/me/draft. The editor stores a
   * per-tab copy in localStorage (fast) and chains here for cross-
   * device sync (canonical). On submit success, clearDraft() runs
   * so coming back to /review doesn't restore a stale draft on top
   * of the freshly submitted review.
   */
  async function fetchDraft(): Promise<{ ok: boolean, draft?: any }> {
    try {
      const res = await useStore('auth').authFetch('/api/me/draft')
      if (!res.ok) return { ok: false }
      const data = await res.json() as { ok?: boolean, draft?: any }
      return { ok: !!data?.ok, draft: data?.draft ?? null }
    }
    catch { return { ok: false } }
  }
  async function saveDraft(patch: { judge_id?: number | null, title?: string, content?: string, rating?: number | null, type?: string, anonymized?: boolean }): Promise<void> {
    try {
      await useStore('auth').authFetch('/api/me/draft', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
    }
    catch { /* drafts are best-effort — localStorage is the safety net */ }
  }
  async function clearDraft(): Promise<void> {
    try {
      await useStore('auth').authFetch('/api/me/draft', { method: 'DELETE' })
    }
    catch { /* best-effort */ }
  }

  /**
   * Upload one or more photos for an existing review (bench-review#31).
   * Multipart payload; the server handles EXIF strip + 3-size resize
   * + storage. Returns the count of successfully persisted photos.
   */
  async function uploadPhotos(reviewId: number, formData: FormData): Promise<{ ok: boolean, added?: number, error?: string, returnedToQueue?: boolean }> {
    try {
      // Don't set Content-Type — let the browser pick the multipart
      // boundary. authFetch's default headers don't include it.
      const res = await useStore('auth').authFetch(`/api/reviews/${reviewId}/photos`, {
        method: 'POST',
        body: formData,
      })
      const data = await res.json().catch(() => ({})) as { ok?: boolean, added?: number, error?: string, returned_to_queue?: boolean }
      if (!res.ok || !data.ok)
        return { ok: false, error: data.error || 'Photo upload failed' }
      // Adding a photo to a PUBLISHED review sends it back for moderation,
      // because the page now shows something no moderator has seen. Passed
      // through so the caller can say so — an author whose review quietly
      // vanished from the site would reasonably think something broke.
      return { ok: true, added: data.added ?? 0, returnedToQueue: !!data.returned_to_queue }
    }
    catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Network error' }
    }
  }

  async function submit(payload: SubmitReviewPayload): Promise<SubmitResult> {
    submitting.set(true)
    try {
      const res = await useStore('auth').authFetch('/api/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({})) as { ok?: boolean, error?: string, errors?: Record<string, string>, review?: JudgeReviewRow }
      if (!res.ok)
        return { ok: false, error: data.error || 'Failed to submit review', errors: data.errors }

      // Optimistic cache update so the author sees their own row even
      // while it sits in `pending`. Other sessions won't get it until
      // the moderator publishes — see SubmitReviewAction.
      if (data.review) {
        const j = data.review.judge_id
        byJudge.set({
          ...byJudge(),
          [j]: [data.review, ...(byJudge()[j] ?? [])],
        })
      }
      return { ok: true, review: data.review }
    }
    catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Network error' }
    }
    finally {
      submitting.set(false)
    }
  }

  function reviewsForJudge(judgeId: number): JudgeReviewRow[] {
    return byJudge()[judgeId] ?? []
  }

  function isLoadingJudge(judgeId: number): boolean {
    return !!loadingByJudge()[judgeId]
  }

  /**
   * Author edit. Sends a partial patch (only changed fields), then
   * refreshes the local `current` slice with the server's response.
   * The server resets `status` to `pending` on every edit, so the
   * UI's status banner flips automatically.
   */
  async function updateOwn(reviewId: number, patch: { title?: string, content?: string, rating?: number, type?: string }): Promise<{ ok: boolean, error?: string }> {
    try {
      const res = await useStore('auth').authFetch(`/api/me/reviews/${reviewId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const data = await res.json().catch(() => ({})) as { ok?: boolean, review?: any, error?: string }
      if (!res.ok || !data.ok)
        return { ok: false, error: data.error || 'Could not save changes' }

      const cur = current()
      if (cur && data.review && Number(cur.id) === Number(reviewId)) {
        current.set({ ...cur, ...data.review })
      }
      return { ok: true }
    }
    catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Network error' }
    }
  }

  /**
   * Author delete. Drops the row + cascaded pivots server-side, then
   * clears local caches so the UI doesn't keep a dangling reference.
   */
  async function deleteOwn(reviewId: number): Promise<{ ok: boolean, error?: string }> {
    try {
      const res = await useStore('auth').authFetch(`/api/me/reviews/${reviewId}`, { method: 'DELETE' })
      const data = await res.json().catch(() => ({})) as { ok?: boolean, error?: string }
      if (!res.ok || !data.ok)
        return { ok: false, error: data.error || 'Could not delete review' }

      // Local-cache cleanup. If the deleted review was `current`,
      // null it out so the next render doesn't show a phantom row.
      // Also strip it from `latest` and any `byJudge` slice.
      if (current()?.id === reviewId) current.set(null)
      latest.set(latest().filter(r => r.id !== reviewId))
      feed.set(feed().filter(r => r.id !== reviewId))
      const next = { ...byJudge() }
      for (const [k, rows] of Object.entries(next))
        next[Number(k)] = rows.filter(r => r.id !== reviewId)
      byJudge.set(next)

      return { ok: true }
    }
    catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Network error' }
    }
  }

  /**
   * Toggle "people find this helpful" for a review.
   *
   * The endpoint is auth-gated. If the caller is anonymous, the auth
   * store's `authFetch` will deliver a 401 — we surface that as
   * `{ ok: false, error: 'auth' }` so the calling component can prompt
   * the user to sign in instead of silently failing.
   *
   * On success, fans the new `{ liked, likes }` pair out to every
   * cache slice that might be showing this review (`current`,
   * `latest`, `byJudge[*]`). Doing the fan-out here rather than at the
   * call site keeps the UI reactive across navigations — clicking
   * like on the detail page and then hitting "← All reviews" shows
   * the updated count in the feed without a refetch.
   */
  async function toggleLike(reviewId: number): Promise<LikeResult> {
    try {
      const res = await useStore('auth').authFetch(`/api/reviews/${reviewId}/like`, {
        method: 'POST',
      })
      if (res.status === 401)
        return { ok: false, error: 'auth' }
      const data = await res.json().catch(() => ({})) as { liked?: boolean, likes?: number, error?: string }
      if (!res.ok)
        return { ok: false, error: data.error || 'Failed to update like' }

      const liked = !!data.liked
      const likes = Number(data.likes ?? 0)

      // Fan-out: patch `current`, `latest`, and every judge slice that
      // includes this review. Each `.set(...)` triggers a single
      // re-render; we only call it for slices that actually changed
      // so unrelated views don't churn.
      const cur = current()
      if (cur && cur.id === reviewId)
        current.set({ ...cur, likes, liked_by_me: liked })

      const prevLatest = latest()
      if (prevLatest.some(r => r.id === reviewId)) {
        latest.set(prevLatest.map(r =>
          r.id === reviewId ? { ...r, likes, liked_by_me: liked } : r,
        ))
      }

      const prevFeed = feed()
      if (prevFeed.some(r => r.id === reviewId)) {
        feed.set(prevFeed.map(r =>
          r.id === reviewId ? { ...r, likes, liked_by_me: liked } : r,
        ))
      }

      const byJudgeMap = byJudge()
      let touched = false
      const nextByJudge: typeof byJudgeMap = {}
      for (const [k, rows] of Object.entries(byJudgeMap)) {
        if (rows.some(r => r.id === reviewId)) {
          nextByJudge[Number(k)] = rows.map(r =>
            r.id === reviewId ? { ...r, likes, liked_by_me: liked } : r,
          )
          touched = true
        }
        else {
          nextByJudge[Number(k)] = rows
        }
      }
      if (touched)
        byJudge.set(nextByJudge)

      return { ok: true, liked, likes }
    }
    catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Network error' }
    }
  }

  // Convenience derived so card UIs can show "Be the first" without
  // peeking into both slices themselves.
  const hasAnyLatest = derived<boolean>(() => latest().length > 0)

  // Flag/report a review for moderation (bench-review#27). Anonymous-friendly
  // (authFetch attaches a token when present; the endpoint allows anonymous
  // reports and de-dupes per reporter). Returns a plain result the caller toasts.
  async function flagReview(reviewId: number, reason: string, details: string | null): Promise<{ ok: boolean, error?: string, duplicate?: boolean }> {
    try {
      const res = await useStore('auth').authFetch(`/api/reviews/${reviewId}/flag`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason, details: details && details.trim() ? details.trim() : null }),
      })
      const data = await res.json().catch(() => ({})) as { ok?: boolean, error?: string, duplicate?: boolean }
      if (!res.ok || !data.ok)
        return { ok: false, error: data.error || 'Could not send the report — try again.', duplicate: data.duplicate }
      return { ok: true, duplicate: data.duplicate }
    }
    catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Network error' }
    }
  }

  function stripViewerFlags<T extends JudgeReviewRow>(row: T): T {
    return {
      ...row,
      user_id: null,
      is_mine: false,
      liked_by_me: false,
      can_respond_as_judge: false,
    } as T
  }

  /** Clear per-viewer flags and private/pending cached rows after logout or account switch. */
  function resetUserState(): void {
    // Drop `current` entirely: it may hold a private pending/rejected review,
    // `can_respond_as_judge`, or the viewer's own real author identity on an
    // anonymized review.
    current.set(null)
    currentNotFound.set(false)
    currentError.set('')
    if (latest().length > 0)
      latest.set(latest().filter(r => !r.status || r.status === 'published').map(stripViewerFlags))
    if (feed().length > 0)
      feed.set(feed().filter(r => !r.status || r.status === 'published').map(stripViewerFlags))
    const byJudgeMap = byJudge()
    const judgeKeys = Object.keys(byJudgeMap)
    if (judgeKeys.length > 0) {
      const next: Record<number, JudgeReviewRow[]> = {}
      for (const k of judgeKeys) {
        const id = Number(k)
        // Drop optimistically inserted pending/rejected rows so a subsequent
        // viewer on the same SPA session never sees another user's private row.
        next[id] = (byJudgeMap[id] ?? [])
          .filter(r => !r.status || r.status === 'published')
          .map(stripViewerFlags)
      }
      byJudge.set(next)
    }
  }

  return {
    latest,
    byJudge,
    loadError,
    loadingLatest,
    loadingByJudge,
    submitting,
    current,
    loadingCurrent,
    currentNotFound,
    currentError,
    hasAnyLatest,
    // Public feed (numbered pagination).
    feed,
    feedPage,
    feedLastPage,
    feedTotal,
    feedSort,
    loadingFeed,
    fetchFeed,
    setFeedSort,
    goToFeedPage,
    fetchLatest,
    fetchByCourtHouse,
    reviewsForCourt,
    isLoadingCourt,
    fetchByJudge,
    judgeSort,
    setJudgeSort,
    judgeMeta,
    fetchById,
    submit,
    updateOwn,
    deleteOwn,
    toggleLike,
    flagReview,
    uploadPhotos,
    fetchDraft,
    saveDraft,
    clearDraft,
    reviewsForJudge,
    isLoadingJudge,
    resetUserState,
  }
})
