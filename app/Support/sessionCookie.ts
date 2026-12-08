import { authCookie, authCookieForBrowserSession, authCookieToken, clearAuthCookie } from '@stacksjs/auth'
import { parseBearerToken } from '@stacksjs/router'

/**
 * Session-cookie plumbing for the auth endpoints.
 *
 * ## Why this exists
 *
 * The session credential used to be written by the BROWSER:
 * `resources/stores/auth.ts` took the token out of the login JSON and did
 * `document.cookie = 'auth-token=…'`. A cookie set that way cannot be
 * `HttpOnly` — the whole point of `document.cookie` is that scripts can
 * write it, and anything a script can write a script can read. So the
 * session token sat in `document.cookie` for 30 days, readable by any
 * injected script. On an app whose core feature is rendering user-submitted
 * rich HTML, that turns a single XSS into full session theft, and the reviewer
 * anonymity the product promises is downstream of those sessions.
 *
 * The fix is to move the write to the server, where `HttpOnly` is available.
 *
 * ## Why this needed almost no new machinery
 *
 * The framework already does cookie auth end-to-end — the app simply wasn't
 * using it:
 *
 *   - `authCookie()` (`@stacksjs/auth`) serialises the cookie and ALWAYS
 *     includes `HttpOnly`. It resolves the name through `authCookieName()`
 *     (`config.auth.cookie.name`, else `defaultTokenName`, else `auth-token`),
 *     the lifetime from `config.auth.tokenExpiry`, and `Secure` from
 *     `shouldSecureAuthCookie()`, which deliberately omits `Secure` on
 *     loopback so sessions still work over plain-http localhost.
 *   - `requestToken()` (which `Auth.user()` and `Auth.logout()` route
 *     through) checks `bearerToken()`, then the `Authorization: Bearer`
 *     header, then FALLS BACK TO THE COOKIE.
 *
 *     The `auth` middleware does NOT go through it. This app's
 *     `app/Middleware/Auth.ts` shadows the framework's, and it read the
 *     `Authorization` header and nothing else, so a cookie-only request was
 *     refused at the gate before `Auth.user()` ever ran: every page load after
 *     signing in answered 401 and the site signed the visitor out. It now
 *     reads the token through `sessionTokenOf()` below, header first, then
 *     this cookie.
 *
 * `config/auth.ts` sets `defaultTokenName: 'auth-token'` and declares no
 * `cookie` block, so the resolved name is `auth-token`. That is the name
 * `resources/stores/auth.ts` writes down as AUTH_COOKIE, and the dev server's
 * page gates read it through `authCookieName()` too, so they all stay in
 * lock-step for free.
 *
 * ## Consequences worth knowing
 *
 * - **The `/api/*` proxy is now load-bearing for auth, not just convenience.**
 *   The cookie is `SameSite=Lax`, so it is only sent on same-site requests. The
 *   deploy contract already requires the host to proxy `/api/*` onto the page
 *   origin (see DEPLOY.md); without it the cookie is never sent and every
 *   request is anonymous.
 * - **CSRF posture is unchanged, not worsened.** `requestToken()` already
 *   accepted the cookie before this change, so cookie-borne requests were
 *   always possible; `SameSite=Lax` is what blocks cross-site state change, and
 *   it withholds the cookie on cross-site POST/PUT/DELETE. That matters because
 *   every mutating route in `routes/api.ts` carries `.skipCsrf()`. It holds as
 *   long as no GET mutates state — currently true, and worth keeping true.
 */

/** Where a request's session token came from. */
export interface SessionToken {
  token: string
  via: 'bearer' | 'cookie'
}

/**
 * The session token a request carries, for the `auth` middleware.
 *
 * The `Authorization: Bearer` header wins: API clients and the iOS app send
 * it. Otherwise the HttpOnly cookie, which is all a browser sends: the page
 * keeps no copy of the token (resources/stores/auth.ts).
 *
 * The header is parsed with `parseBearerToken`, the parser the CSRF check
 * uses, so the two cannot disagree about whether a request carried a bearer
 * token. They did in the framework once: `bearer abc` counted as a token for
 * CSRF, which then skipped the check, while authentication fell back to the
 * cookie (stacksjs/stacks, noted in its default `Auth` middleware).
 */
export function sessionTokenOf(request: Request): SessionToken | null {
  const bearer = parseBearerToken(request.headers.get('authorization'))
  if (bearer)
    return { token: bearer, via: 'bearer' }

  const cookie = authCookieToken(request)
  if (cookie)
    return { token: cookie, via: 'cookie' }

  return null
}

/**
 * JSON response that also installs the HttpOnly session cookie.
 *
 * `expiresIn` is the issued token's lifetime in seconds, as `loginUsingId`
 * returns it, and the cookie then lasts exactly that long. Without it the
 * cookie lasts `config.auth.tokenExpiry`, which is what a token issued with no
 * lifetime of its own gets as well.
 */
export function withSessionCookie(body: unknown, token: string, status = 200, expiresIn?: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Set-Cookie': expiresIn === undefined ? authCookie(token) : authCookieForBrowserSession(token, expiresIn),
      // A cached auth response would hand one visitor another's session.
      'Cache-Control': 'no-store',
    },
  })
}

/** JSON response that clears the session cookie. */
export function withClearedSessionCookie(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Set-Cookie': clearAuthCookie(),
      'Cache-Control': 'no-store',
    },
  })
}
