import { Auth } from '@stacksjs/auth'
import { parseBearerToken, runWithRequest } from '@stacksjs/router'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import authMiddleware from '../../app/Middleware/Auth'
import { sessionTokenOf } from '../../app/Support/sessionCookie'
import { openTestDatabase } from '../helpers/database'

/**
 * Signing in has to survive a page load.
 *
 * Login hands the browser its session as an HttpOnly `auth-token` cookie and
 * the token in the response body. The page keeps the token in memory, so the
 * requests it makes right after signing in carry it as a Bearer header. The
 * next page load forgets it, and from then on the cookie is the only
 * credential the browser sends.
 *
 * The `auth` middleware read the Bearer header and nothing else. So the first
 * page after signing in got 401 from every API call, the client took that as
 * an expired session, cleared it and sent the visitor to the home page,
 * signed out. These tests drive the real middleware with a session sent the
 * way a browser sends it after a reload.
 *
 * Token validation is stood in for, the way the other feature tests stand in
 * for `Auth.user`: the scratch database is built from this app's migrations,
 * and its `oauth_access_tokens` table predates the columns the framework
 * writes when it issues a token. What is under test is which credential the
 * middleware reads and what it does with the answer, and the suspension check
 * still reads `banned_at` from the scratch database. A real token against the
 * real API was checked by hand on the dev server.
 */

const USER_ID = 9301
const BANNED_ID = 9302

/** Tokens the stand-in accepts, and whose they are. */
const TOKEN = 'session-cookie-auth-valid-token'
const BANNED_TOKEN = 'session-cookie-auth-suspended-token'
const OWNERS: Record<string, number> = { [TOKEN]: USER_ID, [BANNED_TOKEN]: BANNED_ID }

const realValidateToken = (Auth as any).validateToken
const realGetUserFromToken = (Auth as any).getUserFromToken

/** A request as the server sees it: headers, and the router's bearerToken() and cookie() helpers. */
function requestWith(headers: Record<string, string>): any {
  const request = new Request('http://localhost:4008/api/me', { headers }) as any
  request.bearerToken = () => parseBearerToken(request.headers.get('authorization'))
  request.cookie = (name: string) => {
    const match = (request.headers.get('cookie') ?? '').match(new RegExp(`(?:^|; )${name}=([^;]*)`))
    return match ? decodeURIComponent(match[1]) : null
  }
  return request
}

async function gate(request: any): Promise<{ status: number, message: string }> {
  try {
    await runWithRequest(request, () => (authMiddleware as any).handle(request))
    return { status: 200, message: 'let through' }
  }
  catch (error: any) {
    return { status: Number(error?.status ?? 500), message: String(error?.message ?? error) }
  }
}

beforeAll(() => {
  const raw = openTestDatabase()
  raw.run('DELETE FROM users WHERE id IN (?, ?)', [USER_ID, BANNED_ID])
  raw.run(
    'INSERT INTO users (id, name, email, created_at, banned_at) VALUES (?, ?, ?, datetime(\'now\'), NULL), (?, ?, ?, datetime(\'now\'), datetime(\'now\'))',
    [USER_ID, 'Cookie Session', 'cookie-session@example.test', BANNED_ID, 'Suspended Session', 'suspended-session@example.test'],
  )
  raw.close()

  ;(Auth as any).validateToken = async (token: string) => token in OWNERS
  ;(Auth as any).getUserFromToken = async (token: string) => (token in OWNERS ? { id: OWNERS[token] } : null)
})

afterAll(() => {
  ;(Auth as any).validateToken = realValidateToken
  ;(Auth as any).getUserFromToken = realGetUserFromToken

  const raw = openTestDatabase()
  raw.run('DELETE FROM users WHERE id IN (?, ?)', [USER_ID, BANNED_ID])
  raw.close()
})

describe('the token a request carries', () => {
  test('a Bearer header, in any letter case, the way the CSRF check reads it', () => {
    expect(sessionTokenOf(requestWith({ authorization: 'Bearer abc' }))).toEqual({ token: 'abc', via: 'bearer' })
    expect(sessionTokenOf(requestWith({ authorization: 'bearer abc' }))).toEqual({ token: 'abc', via: 'bearer' })
  })

  test('otherwise the session cookie, which is all a browser sends after a page load', () => {
    expect(sessionTokenOf(requestWith({ cookie: 'X-CSRF-Token=t; auth-token=abc' }))).toEqual({ token: 'abc', via: 'cookie' })
    expect(sessionTokenOf(requestWith({ authorization: 'Basic dXNlcjpwYXNz', cookie: 'auth-token=abc' }))).toEqual({ token: 'abc', via: 'cookie' })
  })

  test('the header wins when a request carries both', () => {
    expect(sessionTokenOf(requestWith({ authorization: 'Bearer from-header', cookie: 'auth-token=from-cookie' }))).toEqual({ token: 'from-header', via: 'bearer' })
  })

  test('the UI\'s auth-user cookie and the CSRF cookie are not credentials', () => {
    // `auth-user` is readable by script and holds only a name and an email for
    // the header. Treating it as a session would let any script sign in as
    // anyone it can name.
    expect(sessionTokenOf(requestWith({ cookie: 'auth-user=%7B%22id%22%3A1%7D; X-CSRF-Token=t' }))).toBeNull()
    expect(sessionTokenOf(requestWith({}))).toBeNull()
  })
})

describe('the auth middleware accepts the session cookie', () => {
  test('a request carrying only the session cookie is let through', async () => {
    expect(await gate(requestWith({ cookie: `auth-token=${TOKEN}` }))).toEqual({ status: 200, message: 'let through' })
  })

  test('the same token as a Bearer header is still let through', async () => {
    expect(await gate(requestWith({ authorization: `Bearer ${TOKEN}` }))).toEqual({ status: 200, message: 'let through' })
  })

  test('a session cookie holding a token that is not valid is refused', async () => {
    expect(await gate(requestWith({ cookie: 'auth-token=not-a-real-token' }))).toEqual({ status: 401, message: 'Unauthorized. Invalid token.' })
  })

  test('a request with no credential is refused', async () => {
    expect(await gate(requestWith({ cookie: 'X-CSRF-Token=t' }))).toEqual({ status: 401, message: 'Unauthorized. No token or session provided.' })
  })

  test('a suspended account is refused on the cookie as well as the header', async () => {
    const suspended = 'This account has been suspended. Contact support if you believe this is a mistake.'
    expect(await gate(requestWith({ cookie: `auth-token=${BANNED_TOKEN}` }))).toEqual({ status: 403, message: suspended })
    expect(await gate(requestWith({ authorization: `Bearer ${BANNED_TOKEN}` }))).toEqual({ status: 403, message: suspended })
  })
})
