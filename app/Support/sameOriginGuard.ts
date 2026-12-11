import { HttpError } from '@stacksjs/error-handling'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

function parseOrigin(raw: string | undefined | null): URL | null {
  if (!raw) return null
  try {
    return new URL(raw)
  }
  catch {
    return null
  }
}

/**
 * Defense-in-depth same-origin check for cookie-authenticated mutations.
 *
 * `SameSite=Lax` withholds the session cookie on cross-site POST/PUT/PATCH/DELETE,
 * but it does NOT stop a sibling subdomain on the same registrable site from
 * issuing an authenticated state-changing request (e.g. `sub.benchreview.org`
 * posting to `benchreview.org/api/admin/...`). Checking Fetch Metadata
 * (`Sec-Fetch-Site`) and `Origin` closes that gap while leaving Bearer-token
 * clients (iOS app, API tools) and headerless server/test requests untouched.
 */
export function assertSameOriginCookieMutation(request: Request): void {
  const method = (request.method || 'GET').toUpperCase()
  if (SAFE_METHODS.has(method))
    return

  // 1. Fetch Metadata: modern browsers attach Sec-Fetch-Site automatically and
  //    scripts cannot spoof it. Reject `same-site` (sibling subdomains),
  //    `cross-site`, and any unexpected value on state-changing requests.
  const fetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase()
  if (fetchSite && fetchSite !== 'same-origin')
    throw new HttpError(403, 'Cross-origin request blocked.')

  // 2. Origin header: sent on browser mutations (and by older browsers without
  //    Sec-Fetch-Site). Reject `null` (sandboxed iframes / file://) and any
  //    origin that does not match this host or configured APP_URL.
  const rawOrigin = request.headers.get('origin')?.trim()
  if (!rawOrigin)
    return

  if (rawOrigin.toLowerCase() === 'null')
    throw new HttpError(403, 'Cross-origin request blocked.')

  const originUrl = parseOrigin(rawOrigin)
  if (!originUrl)
    throw new HttpError(403, 'Cross-origin request blocked.')

  const reqUrl = parseOrigin(request.url)
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
  const proto = forwardedProto === 'http' || forwardedProto === 'https'
    ? `${forwardedProto}:`
    : (reqUrl?.protocol ?? 'https:')

  const allowed = new Set<string>()
  if (reqUrl)
    allowed.add(reqUrl.origin)

  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  if (forwardedHost) {
    const u = parseOrigin(`${proto}//${forwardedHost}`)
    if (u) allowed.add(u.origin)
  }

  const hostHeader = request.headers.get('host')?.trim()
  if (hostHeader) {
    const u = parseOrigin(`${proto}//${hostHeader}`)
    if (u) allowed.add(u.origin)
  }

  const appUrl = parseOrigin(process.env.APP_URL)
  if (appUrl)
    allowed.add(appUrl.origin)

  if (allowed.has(originUrl.origin))
    return

  // Local dev/preview proxies (e.g. :4000 or :3001 -> API :4008) may forward
  // Origin without x-forwarded-host. Allow matching loopback protocol+host only
  // when the API itself is reached on loopback.
  if (
    reqUrl
    && LOOPBACK_HOSTS.has(reqUrl.hostname)
    && LOOPBACK_HOSTS.has(originUrl.hostname)
    && originUrl.protocol === reqUrl.protocol
  ) {
    return
  }

  throw new HttpError(403, 'Cross-origin request blocked.')
}
