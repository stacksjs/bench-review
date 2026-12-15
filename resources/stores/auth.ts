import type { UserProfile } from '~/resources/types'
import { defineStore, derived, state, useStore } from '@stacksjs/stx'

export interface AuthResult {
  ok: boolean
  error?: string
  user?: UserProfile
}

// The sign-in and sign-up answers also carry the session token, for the iOS
// app, which has no cookie jar. The page reads only the user from them, and
// how long the session lasts.
interface AuthResponse {
  user?: UserProfile
  /** Seconds until the session ends. The sign-in answer has it; sign-up's does not. */
  expires_in?: number
  errors?: Array<{ message: string }>
  message?: string
}

interface RegisterPayload {
  name: string
  email: string
  password: string
  password_confirmation?: string
  /** Explicit assent to the Terms + 18+ (bench-review#54). */
  terms_accepted?: boolean
}

// `AUTH_COOKIE` is the HttpOnly session cookie. Its name must stay in
// lock-step with `config/auth.ts` (defaultTokenName): the framework resolves
// that into authCookieName(), which the auth actions' Set-Cookie, the API's
// `sessionTokenOf()` (app/Support/sessionCookie.ts) and the dev server's page
// gates all use. A script cannot read an HttpOnly cookie, so this file never
// does: it asks GET /api/auth/session instead (`syncSession`). The constant is
// kept as the one place the shared name is written down.
//
// The USER cookie is the page's own readable copy of who is signed in, for the
// header and the rest of the UI. The session endpoint has the final word over
// it.
// eslint-disable-next-line pickier/no-unused-vars -- documents the shared cookie-name contract; see above
const AUTH_COOKIE = 'auth-token'
const USER_COOKIE = 'auth-user'
// How long the user cookie lasts when the session's end is not known: a copy
// written before the cookie recorded it, one the session check rebuilt after
// it was lost, or a sign-up. Thirty days is a remembered session's lifetime
// (config/auth.ts).
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30 // 30 days
// Where the user cookie records when the session ends. See setUserCookie.
const SESSION_ENDS_FIELD = 'session_ends_at'

// Append `; Secure` whenever the page is served over https, so the
// auth/user cookies never travel in cleartext in production. Omitted on
// http (dev/localhost) because browsers drop Secure cookies on http,
// which would silently break the session locally.
function secureAttr(): string {
  return (typeof window !== 'undefined' && window.location?.protocol === 'https:') ? '; Secure' : ''
}

// NOTE: there is deliberately no setAuthCookie().
//
// The session credential is now written by the SERVER as an HttpOnly cookie
// (app/Support/sessionCookie.ts, applied by the app-local Login/Register
// actions). A cookie written here via document.cookie could never be HttpOnly
// — by definition scripts can write it, and whatever a script can write a
// script can read — which left the session token readable for 30 days by any
// injected script. On an app that renders user-submitted rich HTML that turns
// one XSS into session theft.
//
// Nothing client-side needs to read it either: the browser attaches it to
// same-origin requests automatically, and the framework's requestToken() falls
// back to the cookie after checking the Authorization header.
//
// So the page keeps no copy of the token at all, not even in memory. It used
// to hold one in a `token` signal, readable by any script on the page as
// useStore('auth').token(), and send it again as an Authorization header. The
// cookie was already doing that job on every request.

// stx-standards 6.5 says cookies go through `useCookie()`, never
// document.cookie. bench deviates here deliberately, for one reason that is
// specific to what this cookie is.
//
// The serialisation is not the issue — `useCookie` (signals.js:5344) builds
// the identical string: encodeURIComponent, `path=/`, `max-age`,
// `SameSite=Lax`, and `Secure` derived from `location.protocol === 'https:'`.
// Swapping to it would be a wash on correctness, and it escapes the cookie
// NAME before matching, which readCookie() below does not (safe today only
// because both names are constants with no regex metacharacters).
//
// The problem is WHEN it writes. `useCookie` performs its write inside an
// `effect` (signals.js:5370), and `effect` runs immediately on creation
// (signals.js:781, `if (options.immediate !== false) runEffect()`), with no
// option passed to suppress that. So declaring one at store scope rewrites
// the cookie on every page load and refreshes `max-age` each time — a sliding
// expiry.
//
// For this cookie that is not a neutral change. `auth-user` is the UI mirror
// of the HttpOnly `auth-token`, and the two are given the same fixed life
// from the same sign-in: a day, or thirty with Remember me (config/auth.ts).
// Make one slide and it outlives the other: isAuthenticated() stays true
// after the real session is dead, so instead of a clean logged-out render the
// next page load finds the session gone and sends the visitor to sign in.
//
// This file rewrites the cookie too: the session check on every page load, a
// profile edit, a new avatar. So the cookie records when the session ends,
// under SESSION_ENDS_FIELD, and each of those writes keeps that end instead
// of starting the clock again.
//
// Revisit if stx gains a non-eager write (or useCookie takes `{ immediate:
// false }`), at which point this should move over.
function setUserCookie(user: UserProfile, endsAt: number | undefined): void {
  if (typeof document === 'undefined') return
  // `endsAt` is when the session ends, in epoch milliseconds. Unknown, the
  // cookie lasts COOKIE_MAX_AGE.
  const maxAge = endsAt === undefined ? COOKIE_MAX_AGE : Math.max(0, Math.floor((endsAt - Date.now()) / 1000))
  const value = endsAt === undefined ? user : { ...user, [SESSION_ENDS_FIELD]: endsAt }
  document.cookie = `${USER_COOKIE}=${encodeURIComponent(JSON.stringify(value))}; path=/; max-age=${maxAge}; SameSite=Lax${secureAttr()}`
}

/** The page's copy of who is signed in, and when the session behind it ends. */
interface UserCookie {
  user: UserProfile
  /** Epoch milliseconds. Not known for a copy written before it was recorded. */
  endsAt?: number
}

function readUserCookie(): UserCookie | null {
  const raw = readCookie(USER_COOKIE)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return null
    const { [SESSION_ENDS_FIELD]: endsAt, ...user } = parsed as Record<string, unknown>
    return {
      user: user as unknown as UserProfile,
      endsAt: typeof endsAt === 'number' && Number.isFinite(endsAt) ? endsAt : undefined,
    }
  }
  catch {
    // Corrupted JSON: no copy.
    return null
  }
}

/** When a session that lasts `expiresIn` more seconds ends, in epoch milliseconds. */
function sessionEndFrom(expiresIn: unknown): number | undefined {
  return typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0
    ? Date.now() + expiresIn * 1000
    : undefined
}

/**
 * Whether the page shows someone signed in. The store below fills this in.
 * The user cookie ends when the session does, so a page left open past that
 * end still shows who was signed in with no cookie behind it, and a 401 there
 * is still a session that ended.
 */
let pageShowsSignedIn: () => boolean = () => false

/**
 * Drops who the page shows as signed in, and what it held for them. The store
 * below fills this in and signOutAndRedirect calls it, so nothing still bound
 * to `user` shows an ended session while the page is on its way to /login.
 * State kept elsewhere for the signed-in visitor follows `user` from there:
 * BenchHeader empties the notifications store whenever nobody is signed in.
 */
let dropSignedIn: () => void = () => {}

function clearAuthCookies(): void {
  if (typeof document === 'undefined') return
  // Only the USER cookie — it is a non-credential UI mirror, so it stays
  // script-writable. The auth cookie is HttpOnly and a document.cookie
  // expiry for it is simply ignored by the browser; the server clears it
  // (LogoutAction -> clearAuthCookie()).
  //
  // On the 401-expiry path (signOutAndRedirect) no logout request is sent, so
  // the auth cookie outlives this. Not for long: the next page load asks
  // /api/auth/session, and that answer clears a session cookie the server
  // refuses. Until then it fails CLOSED: it names a token the server has
  // already rejected, and clearing the user cookie here means
  // isAuthenticated() is false so nothing retries in a loop.
  document.cookie = `${USER_COOKIE}=; path=/; max-age=0; SameSite=Lax${secureAttr()}`
}

const AUTH_CHANNEL_NAME = 'bench-review-auth'
let authChannel: BroadcastChannel | null = null

function broadcastAuthEvent(type: 'signed-in' | 'signed-out'): void {
  try {
    authChannel?.postMessage({ type })
  }
  catch {
    // Channel unavailable or closed.
  }
}

/**
 * Reset every other store's user-scoped slice when the active account signs
 * out or switches, so SPA navigation on the same tab never leaks a previous
 * user's cached reviews, follows, notifications, admin profile, or viewer flags.
 */
function clearUserScopedStores(): void {
  const resets: Array<() => void> = [
    () => (useStore('profile') as any)?.reset?.(),
    () => (useStore('follows') as any)?.reset?.(),
    () => (useStore('admin') as any)?.reset?.(),
    () => (useStore('adminUsers') as any)?.reset?.(),
    () => (useStore('adminReviews') as any)?.reset?.(),
    () => (useStore('adminFlags') as any)?.reset?.(),
    () => (useStore('adminComments') as any)?.reset?.(),
    () => (useStore('adminCredentials') as any)?.reset?.(),
    () => (useStore('adminJudges') as any)?.reset?.(),
    () => (useStore('adminJudgeSubmissions') as any)?.reset?.(),
    () => (useStore('adminModeration') as any)?.reset?.(),
    () => (useStore('adminSearchDemand') as any)?.reset?.(),
    () => (useStore('reviews') as any)?.resetUserState?.(),
    () => (useStore('richtext') as any)?.reset?.(),
    () => (useStore('notifications') as any)?.clear?.(),
  ]
  for (const run of resets) {
    try {
      run()
    }
    catch {}
  }
}

/** What a session check found. See `syncSession` in the store below. */
export type SessionCheck = 'signed-in' | 'signed-out' | 'ended' | 'unknown'

/**
 * Bumped whenever this tab signs in or out. A session check notes it before
 * asking and compares after, and drops an answer that arrives once it has
 * moved: the check a page starts on load can still be in flight when the
 * visitor signs in, and its "nobody" would sign them straight back out (or,
 * landing after a sign-out, its user would sign them back in).
 */
let sessionEpoch = 0

function readCookie(name: string): string {
  if (typeof document === 'undefined') return ''
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`))
  return match && match[1] !== undefined ? decodeURIComponent(match[1]) : ''
}

// Endpoints where a 401 means "wrong credentials," not "session
// expired" — we must NOT bounce the user, otherwise the inline form-
// error UX gets short-circuited by a redirect to /login itself.
const AUTH_EXEMPT_PATHS = [
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/password/forgot',
  '/api/auth/password/reset',
  // Admin login & MFA are their own credential-verification surfaces — a 401
  // here means "wrong creds or code," not "session expired." Treat them like
  // the normal /auth/login above so inline form-error UX isn't short-circuited
  // by a redirect.
  '/api/admin/auth/login',
  '/api/admin/auth/mfa',
]

// One-shot guard so a burst of parallel 401s after a long idle
// (home page kicks off four fetches at once) only triggers ONE
// cleanup + navigation, not four.
let signingOut = false

/**
 * True when the current pathname requires an authenticated session.
 * Public pages (/, /judges, /reviews, etc.) silently downgrade to signed-out
 * when a stale session expires instead of yanking visitors to /login?expired=1.
 */
function isProtectedPath(pathname: string): boolean {
  if (/^\/admin\/login\/?$/.test(pathname))
    return false
  if (pathname === '/admin' || pathname.startsWith('/admin/'))
    return true
  if (/^\/(?:profile|settings|my-reviews|notifications|review|judges\/review)(?:\/|$)/.test(pathname))
    return true
  if (/^\/article\/[^/]+\/edit(?:\/|$)/.test(pathname))
    return true
  return false
}

function clearExpiredSession(): void {
  sessionEpoch++
  clearAuthCookies()
  dropSignedIn()
}

function signOutAndRedirect(forceRedirect = false): void {
  if (signingOut) return
  clearExpiredSession()
  if (typeof window === 'undefined' || typeof window.location === 'undefined')
    return

  const pathname = window.location.pathname
  if (!forceRedirect && !isProtectedPath(pathname))
    return

  signingOut = true
  // Bounce back to whichever login surface the user came from.
  const onAdmin = pathname.startsWith('/admin')
  const base = onAdmin ? '/admin/login' : '/login'
  if (pathname === base) {
    signingOut = false
    return
  }
  const here = `${pathname}${window.location.search}`
  const skipNext = /^\/(?:login|register|admin\/login)\/?$/.test(pathname)
  const target = skipNext
    ? `${base}?expired=1`
    : `${base}?expired=1&next=${encodeURIComponent(here)}`
  if (typeof (globalThis as any).navigate === 'function')
    (globalThis as any).navigate(target, true)
  else
    window.location.assign(target)
  // Re-arm after the parallel 401 burst settles so SPA navigation back from
  // /login or cross-tab sign-in never leaves this guard permanently stuck.
  setTimeout(() => { signingOut = false }, 500)
}

function isAuthExempt(url: string): boolean {
  return AUTH_EXEMPT_PATHS.some(p => url.endsWith(p) || url.includes(`${p}?`))
}

/**
 * Where signing in lands, from the `next` in the sign-in page's query. `next`
 * is the page that sent the visitor to sign in: the dev server's page gate,
 * and the Follow, edit and judge sign-up buttons, all set it. It was never
 * read, so everyone landed on /profile.
 *
 * Only a page on this site is followed, and it is read the way the browser
 * will read it, so `//elsewhere.example`, or a path with a backslash or a tab
 * in it, cannot send anyone off the site. The sign-in pages are not a
 * destination either. Anything else lands on the profile.
 */
function signInDestination(search: string, origin: string): string {
  const fallback = '/profile'
  const next = new URLSearchParams(search).get('next') ?? ''
  if (!next.startsWith('/'))
    return fallback
  let target: URL
  try {
    target = new URL(next, origin)
  }
  catch {
    return fallback
  }
  if (target.origin !== origin || /^\/(?:login|register)\/?$/.test(target.pathname))
    return fallback
  return `${target.pathname}${target.search}${target.hash}`
}

/**
 * Centralised fetch for authenticated /api/* calls.
 *
 * The HttpOnly session cookie goes with every request on its own. On a
 * 401 to a page that believed it was signed in (the server rejected the
 * session) this clears local auth state and bounces to /login. Lives in
 * the auth store module so it ships in the same bundle as the store
 * — the stx store compiler doesn't follow cross-directory value
 * imports cleanly, and the previous attempt at extracting this into
 * `resources/lib/` blew up with `apiFetch is not defined` at scope-
 * setup time.
 *
 * Stores reach this lazily via `useStore('auth').authFetch(...)` so
 * the cross-store dependency is resolved at call time, never at
 * module-load.
 */
async function _apiFetch(url: string, options: RequestInit = {}): Promise<Response> {
  // The HttpOnly auth cookie is unreadable from here and does not need to be
  // read: the browser attaches it to this same-origin request itself.
  const headers = new Headers(options.headers)
  if (!headers.has('Accept'))
    headers.set('Accept', 'application/json')
  options.headers = headers

  // Whether we BELIEVED we had a session, which is what makes a 401 mean
  // "expired" rather than "not logged in". The credential itself is not
  // observable from script, so the non-credential user cookie stands in for
  // it, and so does a page that shows someone signed in (pageShowsSignedIn).
  const carriedToken = !!readCookie(USER_COOKIE) || pageShowsSignedIn()

  // Explicit, though it is already the default: the session now rides on a
  // cookie, so it must be sent. See DEPLOY.md — the host's same-origin
  // /api/* proxy is load-bearing for auth, not just a convenience.
  options.credentials = options.credentials ?? 'same-origin'

  const res = await fetch(url, options)

  const method = (options.method ?? 'GET').toUpperCase()
  const isMutation = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS'

  // Only treat 401 as "session expired" when we actually sent a
  // token. A 401 on an anonymous request is just "you need to log
  // in" — that's not a logout trigger. Failed mutations always redirect;
  // background GETs on public pages silently clear stale UI state.
  if (res.status === 401 && carriedToken && !isAuthExempt(url))
    signOutAndRedirect(isMutation)

  return res
}

defineStore('auth', () => {
  const user = state<UserProfile | null>(null)
  const sessionStatus = state<'loading' | 'signed-in' | 'signed-out'>('loading')
  const adminVerified = state<boolean>(false)
  // Keyed off the USER object: the page holds no token, the session is the
  // HttpOnly cookie. `user` is painted from the user cookie below at once and
  // then checked with the server by syncSession, so this survives a hard
  // refresh and a lost cookie alike.
  const isAuthenticated = derived<boolean>(() => !!user())
  pageShowsSignedIn = () => !!user()

  // Paint from the user cookie on first import, so the header shows who is
  // signed in without waiting on the network. A cookie rather than
  // localStorage so the pre-paint auth guard reads the same copy (migrated
  // from a prior localStorage scheme). It is only a copy: syncSession, below,
  // asks the server on every page load and corrects it either way.
  if (typeof window !== 'undefined') {
    try {
      // Only the user half is restorable — the credential is HttpOnly by
      // design. The session itself survives because the browser keeps sending
      // that cookie; this just rebuilds the UI's idea of who is signed in.
      const stored = readUserCookie()
      if (stored)
        user.set(stored.user)
    }
    catch {
      // Private-mode browsers or corrupted JSON — drop silently.
    }
  }

  // What signOutAndRedirect calls once apiFetch or syncSession finds the session has ended.
  dropSignedIn = () => {
    user.set(null)
    adminVerified.set(false)
    sessionStatus.set('signed-out')
    clearUserScopedStores()
  }

  // Internal: note who just signed in, in state and the user cookie. The
  // session itself is the HttpOnly cookie the server set on the same answer.
  // signIn, signUp and the admin sign-in all end here, so the success path is
  // the same whichever way in. `expiresIn` is the answer's `expires_in`, the
  // seconds the session lasts, and the user cookie ends when it does.
  function persistAuth(userData?: UserProfile, expiresIn?: number, verifiedAdmin = false): void {
    const previousId = user()?.id
    // A session check started before this sign-in must not undo it.
    sessionEpoch++
    // A new session can end too. The one-shot guard is there to collapse a
    // burst of 401s from one ending, and a page that has signed out and back
    // in without reloading (the page router keeps the store) needs it re-armed.
    signingOut = false
    if (userData) {
      if (previousId !== undefined && previousId !== userData.id)
        clearUserScopedStores()
      user.set(userData)
      adminVerified.set(verifiedAdmin)
      sessionStatus.set('signed-in')
      setUserCookie(userData, sessionEndFrom(expiresIn))
      broadcastAuthEvent('signed-in')
    }
  }

  /**
   * `remember` is the sign-in page's "Remember me": a day unticked, thirty
   * days ticked (config/auth.ts). Always sent, because the server reads a
   * sign-in that does not say as remembered, for the iOS app.
   */
  async function signIn(email: string, password: string, remember = false): Promise<AuthResult> {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ email, password, remember: remember === true }),
      })
      const data = await res.json().catch(() => ({})) as AuthResponse
      if (!res.ok) {
        const msg = data?.errors?.[0]?.message
          || data?.message
          || (res.status === 401 ? 'Incorrect email or password' : 'Login failed')
        return { ok: false, error: msg }
      }
      if ((data as any).requires_two_factor) {
        return {
          ok: false,
          error: 'Two-factor authentication is enabled on this account and is not yet supported on web sign-in.',
        }
      }
      if (!data.user) {
        return { ok: false, error: 'The server did not start a session. Please try again.' }
      }
      persistAuth(data.user, data.expires_in, Boolean((data as any).admin_verified))
      // LoginAction now returns the full SignedInUser shape (roles included);
      // only fall back to checkSession() if a response omits roles.
      if (!Array.isArray(data.user.roles))
        await checkSession()
      return { ok: true, user: data.user }
    }
    catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Network error' }
    }
  }

  /**
   * The token Cloudflare's widget wrote into the signup form, if the widget
   * is on the page at all (it is spliced in at build time, and only when
   * TURNSTILE_SITE_KEY is set — see build.ts).
   *
   * Read here rather than in register.stx because templates must not touch
   * `document` directly, and the store is the layer that already owns talking
   * to the API.
   */
  function turnstileToken(): string {
    if (typeof document === 'undefined')
      return ''
    const field = document.querySelector('[data-turnstile-slot] input[name="cf-turnstile-response"]') as HTMLInputElement | null
    return field?.value ?? ''
  }

  /**
   * A Turnstile token is single-use. Without this, a signup refused for any
   * reason — an email already taken, a weak password — leaves a spent token
   * in the form, and the person's second attempt fails the security check
   * instead, with a message about robots that has nothing to do with what
   * they got wrong.
   */
  function resetTurnstile(): void {
    try {
      (globalThis as any).turnstile?.reset?.()
    }
    catch { /* widget absent or not yet loaded — nothing to reset */ }
  }

  async function signUp(payload: RegisterPayload): Promise<AuthResult> {
    try {
      const body: RegisterPayload & { turnstileToken?: string } = {
        name: payload.name,
        email: payload.email,
        password: payload.password,
        password_confirmation: payload.password_confirmation ?? payload.password,
        terms_accepted: payload.terms_accepted === true,
        turnstileToken: turnstileToken(),
      }
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({})) as AuthResponse
      if (!res.ok) {
        const msg = data?.errors?.[0]?.message || data?.message || 'Registration failed'
        resetTurnstile()
        return { ok: false, error: msg }
      }
      if (!data.user) {
        resetTurnstile()
        return { ok: false, error: 'The server did not start a session. Please try again.' }
      }
      persistAuth(data.user, data.expires_in, false)
      if (!Array.isArray(data.user.roles))
        await checkSession()
      return { ok: true, user: data.user }
    }
    catch (err) {
      resetTurnstile()
      return { ok: false, error: err instanceof Error ? err.message : 'Network error' }
    }
  }

  /**
   * Clear local client session state, reset user-scoped stores, notify sibling
   * tabs, and navigate away. Used after endpoints that already revoked tokens
   * and cleared the HttpOnly cookie server-side (logout, logout-all, delete account).
   */
  function finishLocalSignOut(redirectTo = '/login'): void {
    sessionEpoch++
    signingOut = false
    user.set(null)
    adminVerified.set(false)
    sessionStatus.set('signed-out')
    clearAuthCookies()
    clearUserScopedStores()
    broadcastAuthEvent('signed-out')
    navigate(redirectTo, true)
  }

  async function logout(redirectTo = '/login'): Promise<void> {
    // A session check still in flight must not sign this tab back in.
    sessionEpoch++
    // Best-effort server-side invalidation. Even if it fails (network
    // hiccup, expired token), we still clear local state so the user
    // ends up on /login as expected.
    try {
      // credentials matter here: the server needs the cookie both to find the
      // token it is revoking and to send back the Set-Cookie that clears it.
      await fetch('/api/auth/logout', { method: 'POST', headers: { Accept: 'application/json' }, credentials: 'same-origin' })
    }
    catch {}

    finishLocalSignOut(redirectTo)
  }

  async function logoutEverywhere(): Promise<{ ok: boolean, error?: string }> {
    try {
      const res = await _apiFetch('/api/me/logout-all', { method: 'POST' })
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { error?: string, message?: string }
        return { ok: false, error: data.error || data.message || 'Could not sign out of all devices.' }
      }
      finishLocalSignOut('/login')
      return { ok: true }
    }
    catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Network error' }
    }
  }

  /**
   * For the pages only a signed-in visitor can use, the ones that declare
   * `definePageMeta({ middleware: ['auth'] })`. Call it from the page.
   *
   * The dev server checks the session on every request for those pages.
   * Production serves the static build, which is made once with no visitor,
   * so there is no session to check until the page is in the browser. A
   * visitor this finds signed out goes to /login, with `next` set so that
   * signing in brings them back. The API refuses their requests meanwhile,
   * so the page shows nothing of anyone's.
   *
   * 'ended' is already on its way to /login (signOutAndRedirect). 'unknown'
   * stays where it is: a network blip must never send anyone away.
   */
  async function requireSignIn(): Promise<SessionCheck> {
    const found = await sessionChecked()
    if (found === 'signed-out' && typeof window !== 'undefined') {
      const here = `${window.location.pathname}${window.location.search}`
      navigate(`/login?next=${encodeURIComponent(here)}`, true)
    }
    return found
  }

  /**
   * Inverse of `requireSignIn`: keeps already-signed-in visitors off guest-only
   * pages (`/login`, `/register`) in static builds, where `middleware/guest.ts`
   * cannot see a request at build time.
   */
  async function requireGuest(): Promise<SessionCheck> {
    const found = await sessionChecked()
    if (found === 'signed-in' && typeof window !== 'undefined')
      navigate(afterSignInPath(), true)
    return found
  }

  /**
   * Build a `/login` or `/register` link that preserves `?next=`.
   * - On `/login` or `/register`, forwards any existing `?next=` param.
   * - Elsewhere (except `/admin/login`), sets `next` to the current path+query.
   */
  function signInUrl(base = '/login'): string {
    if (typeof window === 'undefined')
      return base
    const path = window.location.pathname
    if (/^\/(?:login|register)\/?$/.test(path)) {
      const existing = new URLSearchParams(window.location.search).get('next')
      return existing ? `${base}?next=${encodeURIComponent(existing)}` : base
    }
    if (/^\/admin\/login\/?$/.test(path))
      return base
    const here = `${path}${window.location.search}`
    if (here === '/' || here === '')
      return base
    return `${base}?next=${encodeURIComponent(here)}`
  }

  /** Where to go once signed in or signed up. See signInDestination. */
  function afterSignInPath(): string {
    if (typeof window === 'undefined')
      return '/profile'
    return signInDestination(window.location.search, window.location.origin)
  }

  // Public handle for other stores. They reach this via
  // `useStore('auth').authFetch(...)` inside their async methods so
  // the cross-store reference resolves lazily, not at module load.
  const authFetch = _apiFetch

  /**
   * Ask the server who is signed in, and make the page agree with it.
   *
   * The session is an HttpOnly cookie the page cannot read; `user` and the
   * `auth-user` cookie are only the page's copy of it. That copy could be lost
   * while the session lived on (the header then offered "Log in" over a
   * working session, and /login, whose gate does see the session, sent the
   * visitor back home: only clearing cookies got out), or outlive a session
   * the server had ended. Every page load runs this, and so does signing in,
   * so the copy always comes back into line. What it found:
   *
   *   'signed-in'   the server's answer replaces the copy, role names
   *                 included, so a lost copy comes back and isAdmin is right
   *   'signed-out'  no session, and the page agreed
   *   'ended'       no session, though the page thought there was one: it
   *                 signs out the way an expired session always has
   *                 (signOutAndRedirect)
   *   'unknown'     no usable answer (offline, a 5xx, a 429), or this tab
   *                 signed in or out while asking: the page stays as it is,
   *                 because a network blip must never sign anyone out
   *
   * The server answers `{ user }` or `{ user: null }` and never 401, and
   * clears a session cookie it refuses (app/Actions/Auth/SessionAction.ts).
   */
  async function syncSession(): Promise<SessionCheck> {
    const epoch = sessionEpoch
    let answer: unknown = null
    try {
      const res = await _apiFetch('/api/auth/session')
      if (res.ok)
        answer = await res.json().catch(() => null)
    }
    catch {
      // Offline, or the API is unreachable: no answer.
    }

    if (epoch !== sessionEpoch || !answer || typeof answer !== 'object' || !('user' in answer))
      return 'unknown'

    const parsed = answer as { user: UserProfile | null, admin_verified?: boolean, expires_at?: unknown }
    const found = parsed.user
    const rawExpiresAt = parsed.expires_at
    const serverEndsAt = typeof rawExpiresAt === 'number' && Number.isFinite(rawExpiresAt) && rawExpiresAt > Date.now()
      ? rawExpiresAt
      : undefined
    if (found) {
      const current = user()
      // Merge into a copy of the same person only. A copy of someone else
      // (another account signed in from another tab) is replaced outright and
      // every user-scoped store is cleared so no stale data leaks across users.
      const switchedAccount = !!current && current.id !== found.id
      if (switchedAccount)
        clearUserScopedStores()
      const next: UserProfile = current && current.id === found.id ? { ...current, ...found } : found
      // Re-arm the expiry latch when another tab signs back in.
      signingOut = false
      user.set(next)
      adminVerified.set(Boolean(parsed.admin_verified))
      sessionStatus.set('signed-in')
      // Prefer the server's exact token expiry when available so rebuilding a
      // missing `auth-user` cookie on a 1-day session never inflates it to 30 days.
      setUserCookie(next, serverEndsAt ?? readUserCookie()?.endsAt)
      return 'signed-in'
    }

    if (!user() && !readCookie(USER_COOKIE)) {
      adminVerified.set(false)
      sessionStatus.set('signed-out')
      return 'signed-out'
    }

    signOutAndRedirect(false)
    return 'ended'
  }

  // Derived role check (true when the user holds the `admin` role, whether
  // signed in via public login or admin MFA).
  const isAdmin = derived<boolean>(() => !!user()?.roles?.includes('admin'))
  // True only when the current session token also passed the admin MFA step.
  const isAdminVerified = derived<boolean>(() => adminVerified() && !!user()?.roles?.includes('admin'))

  // The latest session check, and the sign-in epoch it started in.
  let lastCheck: { epoch: number, found: Promise<SessionCheck> } | undefined
  let activeCheck: Promise<SessionCheck> | null = null

  function checkSession(): Promise<SessionCheck> {
    const found = syncSession().finally(() => {
      if (activeCheck === found)
        activeCheck = null
    })
    activeCheck = found
    lastCheck = { epoch: sessionEpoch, found }
    return found
  }

  /** Re-sync session when a backgrounded tab returns to view. */
  function syncSessionOnVisible(): Promise<SessionCheck> {
    if (typeof document !== 'undefined' && document.hidden)
      return Promise.resolve('unknown')
    if (activeCheck)
      return activeCheck
    return checkSession()
  }

  // Every page load asks once. Code that must not decide "signed out" from
  // the copy alone (AdminShell's guard) waits for an answer first.
  if (typeof window !== 'undefined') {
    checkSession()
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        authChannel = new BroadcastChannel(AUTH_CHANNEL_NAME)
        authChannel.onmessage = () => {
          void checkSession()
        }
      }
      catch {
        authChannel = null
      }
    }
  }

  /**
   * Resolves with what the latest session check found. If this tab has signed
   * in or out since that check began, its answer no longer describes the tab
   * (the page router can keep one store across a sign-out and a sign-in), so
   * this asks again.
   */
  function sessionChecked(): Promise<SessionCheck> {
    if (typeof window === 'undefined')
      return Promise.resolve('unknown')
    if (!lastCheck || lastCheck.epoch !== sessionEpoch)
      return checkSession()
    return lastCheck.found
  }

  function setUser(next: UserProfile | null): void {
    user.set(next)
    if (next)
      setUserCookie(next, readUserCookie()?.endsAt)
  }

  /**
   * Upload a new profile photo. POSTs the file as multipart to
   * /api/me/avatar; on success mirrors the returned URL onto the cached
   * user (signal + cookie) so every avatar binding updates without a
   * refetch. Content-Type is left unset so the browser writes the
   * multipart boundary itself (authFetch only adds Authorization/Accept).
   */
  async function uploadAvatar(file: File): Promise<{ ok: boolean, avatar?: string, error?: string }> {
    try {
      const form = new FormData()
      form.append('avatar', file)
      const res = await _apiFetch('/api/me/avatar', { method: 'POST', body: form })
      const data = await res.json().catch(() => ({})) as { ok?: boolean, avatar?: string, error?: string }
      if (!res.ok || !data.ok || !data.avatar)
        return { ok: false, error: data.error || 'Upload failed' }
      const merged = { ...(user() ?? {}), avatar: data.avatar } as UserProfile
      user.set(merged)
      setUserCookie(merged, readUserCookie()?.endsAt)
      return { ok: true, avatar: data.avatar }
    }
    catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Network error' }
    }
  }

  /**
   * Verify an emailed link token. Public (pre-auth) endpoint, so it uses a
   * plain fetch rather than authFetch. Keeps fetch out of the component.
   */
  async function verifyEmail(userId: number, token: string): Promise<{ ok: boolean, message?: string }> {
    try {
      const res = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, token }),
      })
      const data = await res.json().catch(() => ({})) as { success?: boolean, message?: string }
      if (!res.ok || !data.success)
        return { ok: false, message: data.message || 'This verification link is invalid or has expired.' }
      return { ok: true }
    }
    catch {
      return { ok: false, message: 'Could not reach the server — please try again.' }
    }
  }

  /**
   * Request a password-reset link. Public (pre-auth) endpoint, so a plain
   * fetch rather than authFetch — same shape as verifyEmail above, and here
   * for the same reason: fetch does not belong in a component
   * (stx-standards 6.6, and bench's own store rule).
   *
   * The action gives every well-formed address the same 200, whether or not
   * an account has it (SendPasswordResetEmailAction), so the answer cannot
   * be used to find out which addresses are registered. This used to report
   * success for every 4xx as well, from when the action answered 404 for an
   * unknown address. That hid the two refusals a visitor needs to hear: an
   * address the server will not take (422), and too many requests (429).
   * Both said "we've sent a password reset link" while nothing was sent.
   *
   * A 404 still reads as sent. Neither refusal depends on whether an account
   * exists: the first is the address's format, the second counts requests
   * from one place.
   */
  async function requestPasswordReset(email: string): Promise<{ ok: boolean, message?: string }> {
    try {
      const res = await fetch('/api/auth/password/forgot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const body = await res.json().catch(() => ({})) as {
        message?: string
        errors?: Record<string, string[] | string>
        retryAfter?: number
      }
      if (res.ok || res.status === 404)
        return { ok: true }
      if (res.status === 429) {
        const minutes = Math.ceil(Number(body?.retryAfter ?? res.headers.get('retry-after')) / 60)
        return {
          ok: false,
          message: Number.isFinite(minutes) && minutes > 0
            ? `Too many reset requests. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`
            : 'Too many reset requests. Try again in a few minutes.',
        }
      }
      if (res.status === 422) {
        const field = body?.errors?.email
        return { ok: false, message: (Array.isArray(field) ? field[0] : field) || 'Enter a valid email address.' }
      }
      return { ok: false, message: body?.message || 'Could not send reset link' }
    }
    catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'Network error' }
    }
  }

  /** Complete a password reset with the emailed token. Public endpoint. */
  async function resetPassword(input: {
    token: string
    email: string
    password: string
    passwordConfirmation: string
  }): Promise<{ ok: boolean, message?: string }> {
    try {
      const res = await fetch('/api/auth/password/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({
          token: input.token,
          email: input.email,
          password: input.password,
          password_confirmation: input.passwordConfirmation,
        }),
      })
      const body = await res.json().catch(() => ({})) as {
        message?: string
        errors?: Array<{ message?: string }>
      }
      if (!res.ok) {
        return {
          ok: false,
          message: body?.errors?.[0]?.message || body?.message || 'Reset link is invalid or expired.',
        }
      }
      return { ok: true }
    }
    catch {
      return { ok: false, message: 'Network error. Please try again.' }
    }
  }

  return {
    user,
    sessionStatus,
    isAuthenticated,
    isAdmin,
    isAdminVerified,
    signIn,
    signUp,
    logout,
    logoutEverywhere,
    finishLocalSignOut,
    verifyEmail,
    requestPasswordReset,
    resetPassword,
    setUser,
    uploadAvatar,
    syncSession,
    syncSessionOnVisible,
    sessionChecked,
    requireSignIn,
    requireGuest,
    signInUrl,
    afterSignInPath,
    authFetch,
    // Exposed for the admin store: admin login POSTs to its own endpoint,
    // whose answer sets the session cookie, then notes the user here the
    // same way the public signIn does.
    persistAuth,
  }
})
