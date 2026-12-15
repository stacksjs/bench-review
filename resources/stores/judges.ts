import type { CourtHouse, Judge } from '~/resources/types'
import { batch, defineStore, derived, state, useStore } from '@stacksjs/stx'

defineStore('judges', () => {
  const judges = state<Judge[]>([])
  const judgesById = state<Record<number, Judge>>({})
  const notFoundById = state<Record<number, boolean>>({})
  const directoryPage = state<Judge[]>([])
  const directoryTotal = state<number>(0)
  const directoryPageNum = state<number>(1)
  const directoryLastPage = state<number>(1)
  const directoryCounts = state<Record<string, number>>({ all: 0, criminal: 0, civil: 0, family: 0, probate: 0, appellate: 0, bankruptcy: 0, other: 0 })
  const directoryStates = state<string[]>([])
  const courtHouses = state<CourtHouse[]>([])
  const categoryCounts = state<Record<string, number>>({})
  const loading = state<boolean>(false)
  let inFlightJudges: Promise<void> | null = null
  let inFlightCategoryCounts: Promise<void> | null = null
  const inFlightJudgeById: Record<number, Promise<Judge | null>> = {}

  // Whether the last directory fetch failed. Without it a down API is
  // indistinguishable from an empty directory: both leave the list empty and
  // loading false, and the view renders "No judges yet" -- a claim about the
  // content that is simply false during an outage. Components read it to show
  // a retry instead of an empty state.
  const loadError = state<string>('')

  // Typeahead results live in their own slice so the directory's
  // `judges` cache stays untouched while a user is mid-search. The
  // search-form (and any future autocomplete) reads `searchResults`;
  // the directory pages keep reading `judges`.
  const searchResults = state<Judge[]>([])
  const searchLoading = state<boolean>(false)
  const searchQuery = state<string>('')

  // Active practice-area category filter ('' = show all). Lifted from
  // CategoriesList's local state so ReviewsFeed (a sibling component
  // mounted in the same view) can react to changes via signal subscription
  // rather than the cross-scope DOM event bus.
  const activeCategory = state<string>('')

  function setActiveCategory(categoryKey: string): void {
    // Toggle off when the user clicks the active category — lets them
    // clear the filter without an explicit "All" button.
    activeCategory.set(activeCategory() === categoryKey ? '' : categoryKey)
  }

  // Mutable scratch so the debounce + abort-on-stale logic can survive
  // re-renders without leaking React-style refs everywhere.
  let searchTimer: ReturnType<typeof setTimeout> | null = null
  let searchAbort: AbortController | null = null

  function setJudges(data: Judge[]): void {
    judges.set(data)
  }

  function setCourtHouses(data: CourtHouse[]): void {
    courtHouses.set(data)
  }

  const filteredJudges = derived<Judge[]>(() => {
    const search = useStore('search')
    const q = search.query()
    const all = judges()
    if (!q) return all
    const needle = q.toLowerCase()
    return all.filter(j =>
      j.name.toLowerCase().includes(needle)
      || j.court.name.toLowerCase().includes(needle)
      || j.location.toLowerCase().includes(needle),
    )
  })

  const filteredCourtHouses = derived<CourtHouse[]>(() => {
    const search = useStore('search')
    const q = search.query()
    const all = courtHouses()
    if (!q) return all
    const needle = q.toLowerCase()
    return all.filter(c =>
      c.name.toLowerCase().includes(needle)
      || c.city.toLowerCase().includes(needle)
      || c.state.toLowerCase().includes(needle),
    )
  })

  const totalResults = derived<number>(() => {
    return filteredJudges().length + filteredCourtHouses().length
  })

  async function fetchJudges(): Promise<void> {
    if (inFlightJudges)
      return inFlightJudges
    inFlightJudges = (async () => {
      loading.set(true)
      loadError.set('')
      try {
        const res = await useStore('auth').authFetch('/api/judges')
        if (res.ok) {
          const data = await res.json() as Judge[]
          judges.set(data)
        }
        else {
          loadError.set('Could not load the judge directory.')
        }
      }
      catch (error) {
        console.error('Failed to fetch judges:', error)
        loadError.set('Could not reach the server.')
      }
      finally {
        loading.set(false)
        inFlightJudges = null
      }
    })()
    return inFlightJudges
  }

  async function fetchJudgesPage(params: {
    page?: number
    perPage?: number
    practiceArea?: string
    state?: string
    rating?: string
    hasReviews?: string
    q?: string
  } = {}): Promise<void> {
    loading.set(true)
    loadError.set('')
    try {
      const qs = new URLSearchParams()
      qs.set('page', String(params.page ?? 1))
      qs.set('per_page', String(params.perPage ?? 12))
      if (params.practiceArea && params.practiceArea !== 'all') qs.set('practice_area', params.practiceArea)
      if (params.state && params.state !== 'all') qs.set('state', params.state)
      if (params.rating && params.rating !== 'all') qs.set('rating', params.rating)
      if (params.hasReviews && params.hasReviews !== 'all') qs.set('has_reviews', params.hasReviews)
      if (params.q && params.q.trim()) qs.set('q', params.q.trim())

      const res = await useStore('auth').authFetch(`/api/judges?${qs.toString()}`)
      if (res.ok) {
        const payload = await res.json() as {
          data?: Judge[]
          total?: number
          page?: number
          last_page?: number
          counts?: Record<string, number>
          states?: string[]
        }
        batch(() => {
          directoryPage.set(Array.isArray(payload.data) ? payload.data : [])
          directoryTotal.set(Number(payload.total ?? 0))
          directoryPageNum.set(Number(payload.page ?? 1))
          directoryLastPage.set(Math.max(1, Number(payload.last_page ?? 1)))
          if (payload.counts) directoryCounts.set(payload.counts)
          if (Array.isArray(payload.states)) directoryStates.set(payload.states)
          loading.set(false)
        })
      }
      else {
        loadError.set('Could not load the judge directory.')
      }
    }
    catch (error) {
      console.error('Failed to fetch judges page:', error)
      loadError.set('Could not reach the server.')
    }
    finally {
      loading.set(false)
    }
  }

  async function fetchJudgeById(id: number): Promise<Judge | null> {
    if (!Number.isInteger(id) || id <= 0)
      return null
    const cached = judgesById()[id]
    if (cached)
      return cached
    const fromList = judges().find(j => Number(j.id) === id)
    if (fromList) {
      judgesById.set({ ...judgesById(), [id]: fromList })
      return fromList
    }
    if (inFlightJudgeById[id])
      return inFlightJudgeById[id]
    inFlightJudgeById[id] = (async () => {
      try {
        const res = await useStore('auth').authFetch(`/api/judges/${id}`)
        if (res.status === 404) {
          notFoundById.set({ ...notFoundById(), [id]: true })
          return null
        }
        if (!res.ok)
          return null
        const data = await res.json() as Judge
        if (data && Number(data.id) === id) {
          judgesById.set({ ...judgesById(), [id]: data })
          if (notFoundById()[id]) {
            const next = { ...notFoundById() }
            delete next[id]
            notFoundById.set(next)
          }
          return data
        }
        return null
      }
      catch (error) {
        console.error(`[judges] fetchJudgeById(${id}) failed:`, error)
        return null
      }
      finally {
        delete inFlightJudgeById[id]
      }
    })()
    return inFlightJudgeById[id]
  }

  async function fetchCategoryCounts(): Promise<void> {
    if (inFlightCategoryCounts)
      return inFlightCategoryCounts
    inFlightCategoryCounts = (async () => {
      try {
        const res = await useStore('auth').authFetch('/api/judges/categories')
        if (res.ok) {
          const data = await res.json() as { counts?: Record<string, number> }
          if (data && data.counts && typeof data.counts === 'object')
            categoryCounts.set(data.counts)
        }
      }
      catch (error) {
        console.error('Failed to fetch judge category counts:', error)
      }
      finally {
        inFlightCategoryCounts = null
      }
    })()
    return inFlightCategoryCounts
  }

  async function fetchCourtHouses(): Promise<void> {
    loading.set(true)
    loadError.set('')
    try {
      const res = await useStore('auth').authFetch('/api/court-houses')
      if (res.ok) {
        const data = await res.json() as CourtHouse[]
        courtHouses.set(data)
      }
      else {
        loadError.set('Could not load the courthouse directory.')
      }
    }
    catch (error) {
      console.error('Failed to fetch court houses:', error)
      loadError.set('Could not reach the server.')
    }
    finally {
      loading.set(false)
    }
  }

  /**
   * Debounced server-side search. Two safety nets baked in:
   *
   *  - **Debounce** (250ms): collapses bursts of keystrokes into one
   *    request. Tunable via the `delay` arg if a caller wants snappier
   *    or lazier feel.
   *  - **AbortController**: cancels the previous in-flight request so
   *    a slow response from query "Sm" can't overwrite the fresh
   *    response from query "Smith" if the user types faster than the
   *    network resolves.
   *
   * Empty/whitespace queries short-circuit to an empty array and
   * cancel any pending fetch — the SPA's empty state takes over.
   */
  function searchJudges(query: string, delay = 250): void {
    searchQuery.set(query)

    if (searchTimer) {
      clearTimeout(searchTimer)
      searchTimer = null
    }

    const trimmed = query.trim()
    if (trimmed.length === 0) {
      if (searchAbort) {
        searchAbort.abort()
        searchAbort = null
      }
      searchResults.set([])
      searchLoading.set(false)
      return
    }

    searchTimer = setTimeout(async () => {
      // Cancel any in-flight request before kicking off a new one.
      if (searchAbort)
        searchAbort.abort()
      const controller = new AbortController()
      searchAbort = controller

      searchLoading.set(true)
      try {
        const res = await useStore('auth').authFetch(`/api/judges/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        })
        if (!res.ok) return
        const data = await res.json() as Judge[]
        // Only write if this controller is still the active one —
        // belt-and-suspenders against the rare case where abort fires
        // AFTER the fetch resolves but BEFORE we get here.
        if (searchAbort === controller)
          searchResults.set(Array.isArray(data) ? data : [])
      }
      catch (err: any) {
        if (err?.name !== 'AbortError')
          console.error('[judges] searchJudges failed:', err)
      }
      finally {
        if (searchAbort === controller) {
          searchLoading.set(false)
          searchAbort = null
        }
      }
    }, delay)
  }

  /**
   * One-shot server search that RETURNS results instead of writing the shared
   * `searchResults` slice — used by the judge-claim signup flow, which needs its
   * own result list independent of the header typeahead. Keeps fetch out of the
   * component (see: no fetches in components).
   */
  /**
   * Report incorrect information on a judge profile (bench-review#50).
   *
   * Returns true, or the server's message so the form can show the specific
   * reason rather than a generic failure.
   */
  async function reportJudgeCorrection(
    judgeId: number,
    payload: { details: string, sourceUrl?: string, submitterEmail?: string },
  ): Promise<true | string> {
    try {
      const res = await fetch(`/api/judges/${judgeId}/correction`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({})) as { ok?: boolean, error?: string }
      if (!res.ok || !data.ok)
        return data.error || 'Could not send that report.'
      return true
    }
    catch (err) {
      return err instanceof Error ? err.message : 'Network error'
    }
  }

  async function fetchJudgeSearch(query: string): Promise<Judge[]> {
    const trimmed = query.trim()
    if (!trimmed)
      return []
    try {
      const res = await useStore('auth').authFetch(`/api/judges/search?q=${encodeURIComponent(trimmed)}`)
      if (!res.ok)
        return []
      const data = await res.json() as Judge[]
      return Array.isArray(data) ? data : []
    }
    catch (err: any) {
      if (err?.name !== 'AbortError')
        console.error('[judges] fetchJudgeSearch failed:', err)
      return []
    }
  }

  /**
   * Submit a judge for the directory. Public endpoint — the form is open to
   * anyone — so a plain fetch rather than an authenticated one. Here rather
   * than in resources/views/judges/submit.stx because components do not
   * fetch (stx-standards 6.6, and bench's own store rule); the view keeps
   * only its form state and the message it shows.
   */
  async function submitJudge(input: Record<string, unknown>): Promise<{ ok: boolean, message?: string }> {
    try {
      const res = await fetch('/api/judges/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(input),
      })
      if (!res.ok)
        return { ok: false, message: 'Could not submit — please try again' }
      return { ok: true }
    }
    catch {
      return { ok: false, message: 'Could not reach the server — please try again' }
    }
  }

  function isJudgeNotFound(id: number): boolean {
    return Boolean(notFoundById()[id])
  }

  return {
    judges,
    judgesById,
    notFoundById,
    isJudgeNotFound,
    directoryPage,
    directoryTotal,
    directoryPageNum,
    directoryLastPage,
    directoryCounts,
    directoryStates,
    loadError,
    courtHouses,
    categoryCounts,
    loading,
    searchResults,
    searchLoading,
    searchQuery,
    activeCategory,
    setActiveCategory,
    setJudges,
    setCourtHouses,
    filteredJudges,
    filteredCourtHouses,
    totalResults,
    fetchJudges,
    fetchJudgesPage,
    fetchJudgeById,
    fetchCategoryCounts,
    fetchCourtHouses,
    searchJudges,
    fetchJudgeSearch,
    reportJudgeCorrection,
    submitJudge,
  }
})
