import { Auth } from '@stacksjs/auth'
import { runWithRequest } from '@stacksjs/router'
import { makeHash } from '@stacksjs/security'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import loginAction from '../../app/Actions/Auth/LoginAction'
import { openTestDatabase } from '../helpers/database'

/**
 * The sign-in action, run for real against the scratch database.
 *
 * Signing in must not depend on how the email is capitalised. Registration
 * stores the email lowercased, and `Auth.attempt()` lowercases the email it
 * is given before it checks the password. LoginAction then looked the account
 * up again by the email exactly as typed, so `Alice@example.com` passed the
 * password check, found no row, and was told "Incorrect email or password"
 * with the right password.
 *
 * A suspended account gets no session, whatever case its email is typed in.
 *
 * "Remember me" decides how long the session lasts. The box on the sign-in
 * page was never sent, so every sign-in lasted thirty days, ticked or not.
 * Unticked is now a day (config/auth.ts, browserSession), and the session
 * cookie lasts as long as the token. A client that does not say, which is how
 * the iOS app signs in, keeps thirty days.
 *
 * The password check is the framework's own. Issuing the token is stood in
 * for: the scratch `oauth_access_tokens` predates the columns the framework
 * writes when it issues one. The stand-in works out the lifetime the way the
 * framework does: the minutes asked for, else `tokenExpiry`. A capitalised
 * sign-in was also checked on the dev server.
 */

const USER = 9821
const OTHER = 9822
const SUSPENDED = 9823
const EMAIL = 'login-case@example.test'
const OTHER_EMAIL = 'login-case-other@example.test'
const SUSPENDED_EMAIL = 'login-case-suspended@example.test'
const PASSWORD = 'login-case-password-1'

const DAY_SECONDS = 24 * 60 * 60
const THIRTY_DAYS_SECONDS = 30 * DAY_SECONDS

const realLoginUsingId = (Auth as any).loginUsingId
const realUser = (Auth as any).user

/** Whose account a token was issued for, in order. */
let issuedFor: number[] = []

/** What each token was asked for, in the same order. */
let issuedWith: Array<{ expiresInMinutes?: number, withRefreshToken?: boolean } | undefined> = []

async function signIn(email: string, password = PASSWORD, extra: Record<string, unknown> = {}): Promise<{ status: number, body: any, cookie: string }> {
  const fields = { email, password, ...extra }
  const req = {
    url: 'http://localhost:4008/api/auth/login',
    method: 'POST',
    headers: new Headers(),
    params: {},
    query: fields,
    get: (k: string) => (fields as any)[k],
    all: () => fields,
  }
  const res: any = await runWithRequest(req as any, () => (loginAction as any).handle(req))
  const status = typeof res?.status === 'number' ? res.status : 200
  const cookie = typeof res?.headers?.get === 'function' ? res.headers.get('set-cookie') ?? '' : ''
  let body: any = null
  try { body = typeof res?.json === 'function' ? await res.json() : res }
  catch { body = res }
  return { status, body, cookie }
}

beforeAll(async () => {
  // Hashed the way config/hashing.ts hashes now. An older hash is upgraded in
  // the background after a sign-in, and a sign-in that overlaps the upgrade
  // is refused, correctly, because the password changed under it.
  const hash = await makeHash(PASSWORD)
  const raw = openTestDatabase()

  // Sign-in reads the two-factor columns the framework adds to `users` in a
  // real database, which this app's own migrations do not create. Same
  // shape as there, added once for the run.
  const columns = (raw.query('SELECT name FROM pragma_table_info(\'users\')').all() as Array<{ name: string }>).map(c => c.name)
  if (!columns.includes('two_factor_secret'))
    raw.run('ALTER TABLE users ADD COLUMN two_factor_secret VARCHAR(255)')
  if (!columns.includes('two_factor_enabled'))
    raw.run('ALTER TABLE users ADD COLUMN two_factor_enabled BOOLEAN DEFAULT 0')
  if (!columns.includes('two_factor_last_used_step'))
    raw.run('ALTER TABLE users ADD COLUMN two_factor_last_used_step BIGINT')

  raw.run('DELETE FROM users WHERE id IN (?, ?, ?)', [USER, OTHER, SUSPENDED])
  raw.run(
    'INSERT INTO users (id, name, email, password, created_at, banned_at) VALUES (?, ?, ?, ?, datetime(\'now\'), NULL), (?, ?, ?, ?, datetime(\'now\'), NULL), (?, ?, ?, ?, datetime(\'now\'), datetime(\'now\'))',
    [USER, 'Login Case', EMAIL, hash, OTHER, 'Login Case Other', OTHER_EMAIL, hash, SUSPENDED, 'Login Case Suspended', SUSPENDED_EMAIL, hash],
  )
  raw.close()

  ;(Auth as any).loginUsingId = async (userId: number, options?: { expiresInMinutes?: number, withRefreshToken?: boolean }) => {
    issuedFor.push(userId)
    issuedWith.push(options)
    // As the framework works it out: the minutes asked for, else tokenExpiry,
    // which config/auth.ts sets to thirty days.
    const minutes = options?.expiresInMinutes ?? THIRTY_DAYS_SECONDS / 60
    return {
      user: { id: userId, email: userId === USER ? EMAIL : OTHER_EMAIL, name: 'Login Case' },
      token: `login-case-token-${userId}`,
      refreshToken: undefined,
      expiresIn: minutes * 60,
    }
  }
})

afterEach(() => {
  issuedFor = []
  issuedWith = []
  ;(Auth as any).user = realUser
})

afterAll(() => {
  ;(Auth as any).loginUsingId = realLoginUsingId
  ;(Auth as any).user = realUser

  const raw = openTestDatabase()
  raw.run('DELETE FROM users WHERE id IN (?, ?, ?)', [USER, OTHER, SUSPENDED])
  raw.close()
})

describe('signing in with the email in any case', () => {
  test('the email as stored signs in', async () => {
    const { status, body } = await signIn(EMAIL)
    expect(status).toBe(200)
    expect(body.user.id).toBe(USER)
    expect(issuedFor).toEqual([USER])
  })

  test('the same email capitalised signs in to the same account', async () => {
    const { status, body } = await signIn('Login-Case@Example.test')
    expect(status).toBe(200)
    expect(body.user.id).toBe(USER)
    expect(issuedFor).toEqual([USER])
  })

  test('all in capitals, with spaces around it, still the same account', async () => {
    const { status } = await signIn(`  ${EMAIL.toUpperCase()}  `)
    expect(status).toBe(200)
    expect(issuedFor).toEqual([USER])
  })

  test('another account signed in on the request does not change whose session is issued', async () => {
    // The token goes to the account whose password was checked, not to
    // whoever the request already carries.
    ;(Auth as any).user = async () => ({ id: OTHER, email: OTHER_EMAIL })
    const { status, body } = await signIn('Login-Case@Example.test')
    expect(status).toBe(200)
    expect(body.user.id).toBe(USER)
    expect(issuedFor).toEqual([USER])
  })

  test('the wrong password is still refused, in any case', async () => {
    const { status } = await signIn('Login-Case@Example.test', 'not-the-password')
    expect(status).toBe(401)
    expect(issuedFor).toEqual([])
  })
})

describe('a suspended account', () => {
  test('gets no session, and is told why', async () => {
    const { status, body } = await signIn('Login-Case-Suspended@Example.test')
    expect(status).toBe(403)
    expect(String(body.message)).toContain('suspended')
    expect(issuedFor).toEqual([])
  })
})

describe('Remember me', () => {
  test('left unticked, the session lasts a day, and so does its cookie', async () => {
    const { status, body, cookie } = await signIn(EMAIL, PASSWORD, { remember: false })
    expect(status).toBe(200)
    expect(issuedWith).toEqual([{ expiresInMinutes: 24 * 60, withRefreshToken: true }])
    expect(body.expires_in).toBe(DAY_SECONDS)
    expect(cookie).toContain('auth-token=login-case-token-')
    expect(cookie).toContain(`Max-Age=${DAY_SECONDS}`)
    expect(cookie).toContain('HttpOnly')
  })

  test('ticked, it lasts thirty days, and so does its cookie', async () => {
    const { status, body, cookie } = await signIn(EMAIL, PASSWORD, { remember: true })
    expect(status).toBe(200)
    expect(issuedWith).toEqual([{ expiresInMinutes: 30 * 24 * 60, withRefreshToken: true }])
    expect(body.expires_in).toBe(THIRTY_DAYS_SECONDS)
    expect(cookie).toContain(`Max-Age=${THIRTY_DAYS_SECONDS}`)
  })

  test('not said at all, as the iOS app signs in, it lasts thirty days as before', async () => {
    const { status, body, cookie } = await signIn(EMAIL)
    expect(status).toBe(200)
    expect(issuedWith).toEqual([{ expiresInMinutes: 30 * 24 * 60, withRefreshToken: true }])
    expect(body.expires_in).toBe(THIRTY_DAYS_SECONDS)
    expect(cookie).toContain(`Max-Age=${THIRTY_DAYS_SECONDS}`)
  })

  test('a null is not saying either', async () => {
    const { status, cookie } = await signIn(EMAIL, PASSWORD, { remember: null })
    expect(status).toBe(200)
    expect(cookie).toContain(`Max-Age=${THIRTY_DAYS_SECONDS}`)
  })

  test('the wrong password issues nothing, ticked or not', async () => {
    const { status, cookie } = await signIn(EMAIL, 'not-the-password', { remember: false })
    expect(status).toBe(401)
    expect(issuedWith).toEqual([])
    expect(cookie).toBe('')
  })
})
