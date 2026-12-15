import { Auth } from '@stacksjs/auth'
import { parseBearerToken, runWithRequest } from '@stacksjs/router'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import sessionAction from '../../app/Actions/Auth/SessionAction'
import meAction from '../../app/Actions/Me/MeAction'
import { openTestDatabase } from '../helpers/database'

/**
 * Every page asks GET /api/auth/session who is signed in.
 *
 * The session is an HttpOnly cookie, so a page cannot see it. It kept a copy
 * (the `auth-user` cookie) and trusted that. When the copy was lost and the
 * session was not, the header offered "Log in" over a working session, and
 * /login, whose gate does check the session, sent the visitor back to the
 * home page. Clearing cookies was the only way out.
 *
 * What the page relies on, held down here:
 *
 *   - the answer is a 200, `{ user }` or `{ user: null }`, never a 401
 *   - a session the `auth` middleware accepts answers with the /api/me
 *     fields, roles included, since that is what the header shows
 *   - a session cookie the middleware refuses is cleared in the same answer;
 *     a refused Bearer header says nothing about the cookie, so it stays
 *   - an error on the way (the database unreachable) fails, and clears nothing
 *
 * Token validation is stood in for, as in session-cookie-auth.test.ts: the
 * scratch database's `oauth_access_tokens` predates the columns the framework
 * writes when it issues a token. The suspension check and the role lookup run
 * against the scratch database for real.
 */

const USER_ID = 9311
const ADMIN_ID = 9312
const BANNED_ID = 9313

const PEOPLE: Record<number, { id: number, email: string, name: string }> = {
  [USER_ID]: { id: USER_ID, email: 'session-reader@example.test', name: 'Session Reader' },
  [ADMIN_ID]: { id: ADMIN_ID, email: 'session-admin@example.test', name: 'Session Admin' },
  [BANNED_ID]: { id: BANNED_ID, email: 'session-suspended@example.test', name: 'Session Suspended' },
}

/** Tokens the stand-in accepts, and whose they are. */
const TOKEN = 'session-endpoint-reader-token'
const ADMIN_TOKEN = 'session-endpoint-admin-token'
const BANNED_TOKEN = 'session-endpoint-suspended-token'
const OWNERS: Record<string, number> = { [TOKEN]: USER_ID, [ADMIN_TOKEN]: ADMIN_ID, [BANNED_TOKEN]: BANNED_ID }

/** A token whose check cannot reach the database. */
const UNREACHABLE_TOKEN = 'session-endpoint-database-down'

const realValidateToken = (Auth as any).validateToken
const realGetUserFromToken = (Auth as any).getUserFromToken
const realUser = (Auth as any).user

let adminRoleId = 0

/** A request as the server sees it: headers, and the router's bearerToken() and cookie() helpers. */
function requestWith(headers: Record<string, string>): any {
  const request = new Request('http://localhost:4008/api/auth/session', { headers }) as any
  request.bearerToken = () => parseBearerToken(request.headers.get('authorization'))
  request.cookie = (name: string) => {
    const match = (request.headers.get('cookie') ?? '').match(new RegExp(`(?:^|; )${name}=([^;]*)`))
    return match ? decodeURIComponent(match[1]) : null
  }
  return request
}

async function call(action: unknown, request: any): Promise<Response> {
  return await runWithRequest(request, () => (action as any).handle(request))
}

function askSession(headers: Record<string, string>): Promise<Response> {
  return call(sessionAction, requestWith(headers))
}

beforeAll(() => {
  const raw = openTestDatabase()
  raw.run('DELETE FROM users WHERE id IN (?, ?, ?)', [USER_ID, ADMIN_ID, BANNED_ID])
  raw.run(
    'INSERT INTO users (id, name, email, created_at, banned_at) VALUES (?, ?, ?, datetime(\'now\'), NULL), (?, ?, ?, datetime(\'now\'), NULL), (?, ?, ?, datetime(\'now\'), datetime(\'now\'))',
    [
      USER_ID, PEOPLE[USER_ID].name, PEOPLE[USER_ID].email,
      ADMIN_ID, PEOPLE[ADMIN_ID].name, PEOPLE[ADMIN_ID].email,
      BANNED_ID, PEOPLE[BANNED_ID].name, PEOPLE[BANNED_ID].email,
    ],
  )

  // Role grants live in the framework's `user_roles`, which this app's own
  // migrations do not create (the framework does, in a real database). Same
  // shape as there.
  raw.run(`CREATE TABLE IF NOT EXISTS "user_roles" (
    "user_id" INTEGER NOT NULL,
    "role_id" INTEGER NOT NULL,
    "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("user_id", "role_id")
  )`)
  raw.run('INSERT INTO roles (name, guard_name) VALUES (?, ?)', ['admin', 'web'])
  adminRoleId = Number((raw.query('SELECT last_insert_rowid() AS id').get() as { id: number }).id)
  raw.run('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)', [ADMIN_ID, adminRoleId])
  raw.close()

  ;(Auth as any).validateToken = async (token: string) => {
    if (token === UNREACHABLE_TOKEN)
      throw new Error('database is unreachable')
    return token in OWNERS
  }
  ;(Auth as any).getUserFromToken = async (token: string) => (token in OWNERS ? { ...PEOPLE[OWNERS[token]] } : undefined)
})

afterAll(() => {
  ;(Auth as any).validateToken = realValidateToken
  ;(Auth as any).getUserFromToken = realGetUserFromToken
  ;(Auth as any).user = realUser

  const raw = openTestDatabase()
  raw.run('DELETE FROM user_roles WHERE user_id IN (?, ?, ?)', [USER_ID, ADMIN_ID, BANNED_ID])
  raw.run('DELETE FROM roles WHERE id = ?', [adminRoleId])
  raw.run('DELETE FROM users WHERE id IN (?, ?, ?)', [USER_ID, ADMIN_ID, BANNED_ID])
  raw.close()
})

describe('who is signed in', () => {
  test('nobody: a 200 that says so, not a 401, and the cookie is left alone', async () => {
    const res = await askSession({})

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ user: null, admin_verified: false })
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  test('a live session cookie: who it is, with the role names the header uses', async () => {
    const res = await askSession({ cookie: `X-CSRF-Token=t; auth-token=${ADMIN_TOKEN}` })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      user: {
        id: ADMIN_ID,
        email: PEOPLE[ADMIN_ID].email,
        name: PEOPLE[ADMIN_ID].name,
        avatar: null,
        created_at: expect.any(String),
        email_verified: false,
        credential_type: null,
        credential_state: null,
        roles: ['admin'],
      },
      admin_verified: false,
    })
    expect(res.headers.get('set-cookie')).toBeNull()
    // The answer depends on the visitor's cookie, so it must never be cached.
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  test('a Bearer header, as API clients and the iOS app send it', async () => {
    const res = await askSession({ authorization: `Bearer ${TOKEN}` })

    expect(await res.json()).toEqual({
      user: {
        id: USER_ID,
        email: PEOPLE[USER_ID].email,
        name: PEOPLE[USER_ID].name,
        avatar: null,
        created_at: expect.any(String),
        email_verified: false,
        credential_type: null,
        credential_state: null,
        roles: [],
      },
      admin_verified: false,
    })
  })

  test('the same fields /api/me answers, since both land in the same auth-user cookie', async () => {
    ;(Auth as any).user = async () => ({ ...PEOPLE[ADMIN_ID] })
    try {
      const me = await call(meAction, requestWith({ cookie: `auth-token=${ADMIN_TOKEN}` }))
      const session = await askSession({ cookie: `auth-token=${ADMIN_TOKEN}` })

      expect(me.status).toBe(200)
      expect((await session.json()).user).toEqual(await me.json())
    }
    finally {
      ;(Auth as any).user = realUser
    }
  })
})

describe('a session the server refuses', () => {
  test('a dead session cookie is cleared in the same answer', async () => {
    const res = await askSession({ cookie: 'auth-token=revoked-or-expired-token' })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ user: null, admin_verified: false })
    // A script cannot remove an HttpOnly cookie; only this can.
    const cleared = res.headers.get('set-cookie') ?? ''
    expect(cleared.startsWith('auth-token=')).toBe(true)
    expect(cleared).toContain('Max-Age=0')
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  test('a suspended account is signed out, and its cookie cleared', async () => {
    const res = await askSession({ cookie: `auth-token=${BANNED_TOKEN}` })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ user: null, admin_verified: false })
    expect(res.headers.get('set-cookie') ?? '').toContain('Max-Age=0')
  })

  test('a refused Bearer header leaves the cookie alone', async () => {
    // The header is the tab's own copy of an older token. The cookie may hold
    // a newer session, and this answer has not judged it.
    const res = await askSession({ authorization: 'Bearer revoked-tab-token', cookie: `auth-token=${TOKEN}` })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ user: null, admin_verified: false })
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  test('an error on the way is not a refusal: it fails, and clears nothing', async () => {
    // A database blip must not sign anyone out. The store treats a failed
    // check as no answer and leaves the page as it was.
    await expect(askSession({ cookie: `auth-token=${UNREACHABLE_TOKEN}` })).rejects.toThrow('database is unreachable')
  })
})
