import { defineStore, derived, state, useStore } from '@stacksjs/stx'

export interface AdminRole {
  id: number
  name: string
  guard_name: string
}

export interface AdminUser {
  id: number
  email: string
  name: string
  roles: AdminRole[]
}

// The code step's answer also carries the session token, as every sign-in
// answer does for the iOS app. The page reads only the user from it.
interface AdminLoginResponse {
  user?: { id: number, email: string, name: string }
  error?: string
  /** Set by step one: the password was right, now the emailed code is needed. */
  mfa_required?: boolean
  challenge?: string
  sent_to?: string
  expires_in?: number
}

/**
 * What a password submission produced (bench-review#56):
 *   'mfa'    — credentials accepted, a code is in the admin's inbox
 *   'ok'     — a session exists (only reachable from the code step)
 *   'failed' — see `loginError`
 */
export type AdminLoginOutcome = 'ok' | 'mfa' | 'failed'

defineStore('admin', () => {
  // Mirror of the signed-in admin's profile + roles. Kept separate
  // from the public auth store's `user` because the admin surface
  // wants role hydration that the regular login response doesn't
  // include — and we don't want to bloat the public auth payload
  // with role data every other view doesn't need.
  const currentUser = state<AdminUser | null>(null)

  // True when the current admin actually has the 'admin' role.
  // Drives client-side UI guards (sidebar visibility, redirect on
  // page mount). The server-side `admin` middleware is the actual
  // gate; this is just for UX.
  const isAdmin = derived<boolean>(() => {
    const u = currentUser()
    if (!u) return false
    return u.roles.some(r => r.name === 'admin')
  })

  const loginError = state<string>('')
  const loginLoading = state<boolean>(false)

  // The in-flight second factor. `mfaChallenge` is the opaque handle from step
  // one; `mfaSentTo` is the masked address, shown so an admin knows which
  // inbox to open. Both clear when a session is established or the attempt is
  // abandoned.
  const mfaChallenge = state<string>('')
  const mfaSentTo = state<string>('')

  /**
   * Step one: the password. A correct admin password no longer produces a
   * session (bench-review#56) — it produces a challenge and an emailed code,
   * which `verifyAdminCode` exchanges for one.
   */
  async function adminLogin(email: string, password: string): Promise<AdminLoginOutcome> {
    loginError.set('')
    loginLoading.set(true)
    mfaChallenge.set('')
    mfaSentTo.set('')
    try {
      const res = await fetch('/api/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      const data = await res.json().catch(() => ({})) as AdminLoginResponse
      if (!res.ok) {
        loginError.set(
          data?.error
          || (res.status === 401 ? 'Incorrect email or password'
            : res.status === 403 ? 'This account does not have admin access.'
              : 'Login failed'),
        )
        return 'failed'
      }
      if (!data.mfa_required || !data.challenge) {
        // The server is the only thing that decides whether a factor is
        // required, and this client has no path that skips it. A 200 without
        // a challenge means the two sides disagree about the flow, so refuse
        // rather than guess.
        loginError.set('Unexpected sign-in response. Please try again.')
        return 'failed'
      }
      mfaChallenge.set(data.challenge)
      mfaSentTo.set(data.sent_to || 'your email')
      return 'mfa'
    }
    catch (err) {
      loginError.set(err instanceof Error ? err.message : 'Network error')
      return 'failed'
    }
    finally {
      loginLoading.set(false)
    }
  }

  /**
   * Step two: the emailed code, exchanged for a session.
   */
  async function verifyAdminCode(code: string): Promise<AdminLoginOutcome> {
    const challenge = mfaChallenge()
    if (!challenge) {
      loginError.set('That sign-in attempt is no longer valid. Sign in again.')
      return 'failed'
    }
    loginError.set('')
    loginLoading.set(true)
    try {
      const res = await fetch('/api/admin/auth/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ challenge, code }),
      })
      const data = await res.json().catch(() => ({})) as AdminLoginResponse
      if (!res.ok) {
        loginError.set(data?.error || 'That code is not right.')
        // A dead challenge (expired, already used, out of attempts) cannot be
        // retried, so drop it and send them back to the password step rather
        // than letting them type into a field that can no longer work.
        if (res.status === 409) {
          mfaChallenge.set('')
          mfaSentTo.set('')
        }
        return 'failed'
      }
      if (!data.user) {
        loginError.set('The server did not start a session. Sign in again.')
        return 'failed'
      }
      const authStore = useStore('auth')
      // The server set the HttpOnly session cookie on this response, and that
      // cookie is the whole session. Pass `verifiedAdmin = true` so both stores
      // know this session passed the MFA step immediately.
      authStore.persistAuth(data.user as any, data.expires_in, true)
      mfaChallenge.set('')
      mfaSentTo.set('')
      // Verify the freshly-minted admin session and hydrate full AdminRole[]
      // metadata on adminStore. Skip the redundant syncSession() round-trip
      // when AdminMfaVerifyAction already returned the full SignedInUser roles.
      const verified = await fetchMe()
      if (!verified) {
        loginError.set('Your admin session could not be verified. Please sign in again.')
        return 'failed'
      }
      if (!Array.isArray((data.user as any).roles))
        await authStore.syncSession()
      return 'ok'
    }
    catch (err) {
      loginError.set(err instanceof Error ? err.message : 'Network error')
      return 'failed'
    }
    finally {
      loginLoading.set(false)
    }
  }

  /** Abandon an in-flight second factor and go back to the password step. */
  function cancelMfa(): void {
    mfaChallenge.set('')
    mfaSentTo.set('')
    loginError.set('')
  }

  let inFlightVerify: Promise<boolean> | null = null

  /**
   * Resolve the signed-in admin profile + roles via `GET /api/admin/me`
   * (behind both `auth` and `admin` middleware).
   *
   * Returns true if the session is a verified admin session, false otherwise.
   */
  async function fetchMe(): Promise<boolean> {
    const authStore = useStore('auth')
    try {
      const res = await authStore.authFetch('/api/admin/me')
      if (!res.ok) {
        currentUser.set(null)
        return false
      }
      const data = await res.json() as { user?: AdminUser | null }
      const mine = data?.user ?? null
      currentUser.set(mine)
      return !!mine && mine.roles.some(r => r.name === 'admin')
    }
    catch {
      currentUser.set(null)
      return false
    }
  }

  /**
   * Single-flight admin session check for child admin views/tables so they
   * never fire `/api/admin/*` before `AdminShell` verifies MFA admin access.
   */
  async function ensureVerified(): Promise<boolean> {
    if (isAdmin()) return true
    if (inFlightVerify) return inFlightVerify
    inFlightVerify = (async () => {
      const authStore = useStore('auth')
      if (await authStore.sessionChecked() !== 'signed-in' || !authStore.isAdminVerified()) {
        currentUser.set(null)
        return false
      }
      return fetchMe()
    })()
    try {
      return await inFlightVerify
    }
    finally {
      inFlightVerify = null
    }
  }

  /** Where to land after admin sign-in (only same-origin `/admin*` paths, never `/admin/login`). */
  function afterAdminSignInPath(): string {
    const fallback = '/admin'
    if (typeof window === 'undefined')
      return fallback
    const next = new URLSearchParams(window.location.search).get('next') ?? ''
    if (!next.startsWith('/admin'))
      return fallback
    let target: URL
    try {
      target = new URL(next, window.location.origin)
    }
    catch {
      return fallback
    }
    if (target.origin !== window.location.origin || /^\/admin\/login\/?$/.test(target.pathname))
      return fallback
    return `${target.pathname}${target.search}${target.hash}`
  }

  async function signOut(): Promise<void> {
    currentUser.set(null)
    await useStore('auth').logout('/admin/login')
  }

  function reset(): void {
    inFlightVerify = null
    currentUser.set(null)
    mfaChallenge.set('')
    mfaSentTo.set('')
    loginError.set('')
  }

  return {
    currentUser,
    isAdmin,
    loginError,
    loginLoading,
    adminLogin,
    verifyAdminCode,
    cancelMfa,
    mfaChallenge,
    mfaSentTo,
    fetchMe,
    ensureVerified,
    afterAdminSignInPath,
    signOut,
    reset,
  }
})
