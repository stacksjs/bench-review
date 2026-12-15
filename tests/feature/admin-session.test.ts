import { Auth } from '@stacksjs/auth'
import { runWithRequest } from '@stacksjs/router'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ADMIN_SESSION_TOKEN_NAME, isAdminSession, recordAdminSession } from '../../app/Helpers/adminMfa'
import adminMiddleware from '../../app/Middleware/Admin'
import { openTestDatabase } from '../helpers/database'

/**
 * The admin panel needs the emailed code, not just the role.
 *
 * Admin sign-in is a password, then a 6-digit code sent by email. But the
 * admin middleware checked the role and nothing else, and an admin who signed
 * in at the public /login also has the role. That ordinary session opened
 * every /api/admin route, so the code guarded only the admin sign-in page.
 *
 * Now the code step records the token it issues in `admin_sessions`, and the
 * middleware requires that record. These tests drive the real middleware
 * against the scratch database. `Auth.user` and `Auth.currentAccessToken` are
 * stood in for, as in the other feature tests: the scratch
 * `oauth_access_tokens` predates the columns the framework writes when it
 * issues or looks up a token. The code step itself, issuing and recording a
 * real token, was checked by hand on the dev server.
 */

const ADMIN = 9811
const OTHER_ADMIN = 9812
const DEMOTED = 9813

/** Tokens, by how each one was issued. */
const CODE_TOKEN = 9811001 // the admin sign-in, password plus code
const PASSWORD_TOKEN = 9811002 // the public /login, password only
const NAMED_TOKEN = 9811003 // minted through POST /auth/token, named like an admin session
const OTHER_CODE_TOKEN = 9812001 // another admin's code session
const DEMOTED_CODE_TOKEN = 9813001 // a code session whose owner has since lost the role

const NAMES: Record<number, string> = {
  [CODE_TOKEN]: ADMIN_SESSION_TOKEN_NAME,
  [PASSWORD_TOKEN]: 'auth-token',
  [NAMED_TOKEN]: ADMIN_SESSION_TOKEN_NAME,
  [OTHER_CODE_TOKEN]: ADMIN_SESSION_TOKEN_NAME,
  [DEMOTED_CODE_TOKEN]: ADMIN_SESSION_TOKEN_NAME,
}

const realUser = (Auth as any).user
const realCurrentAccessToken = (Auth as any).currentAccessToken

let adminRoleId = 0
let signedIn: { userId: number, tokenId: number | null } | null = null

/** Run the admin middleware as `userId` holding `tokenId`, and say what it did. */
async function gate(userId: number | null, tokenId: number | null): Promise<{ status: number, message: string }> {
  signedIn = userId === null ? null : { userId, tokenId }
  const request = new Request('http://localhost:4008/api/admin/users') as any
  try {
    await runWithRequest(request, () => (adminMiddleware as any).handle(request))
    return { status: 200, message: 'let through' }
  }
  catch (error: any) {
    return { status: Number(error?.status ?? 500), message: String(error?.message ?? error) }
  }
}

beforeAll(async () => {
  const raw = openTestDatabase()
  raw.run('DELETE FROM users WHERE id IN (?, ?, ?)', [ADMIN, OTHER_ADMIN, DEMOTED])
  raw.run(
    'INSERT INTO users (id, name, email, created_at) VALUES (?, ?, ?, datetime(\'now\')), (?, ?, ?, datetime(\'now\')), (?, ?, ?, datetime(\'now\'))',
    [
      ADMIN, 'Code Admin', 'admin-session@example.test',
      OTHER_ADMIN, 'Other Admin', 'admin-session-other@example.test',
      DEMOTED, 'Demoted Admin', 'admin-session-demoted@example.test',
    ],
  )

  // Role grants live in the framework's `user_roles`, which this app's own
  // migrations do not create. Same shape as tests/feature/session-endpoint.test.ts.
  raw.run(`CREATE TABLE IF NOT EXISTS "user_roles" (
    "user_id" INTEGER NOT NULL,
    "role_id" INTEGER NOT NULL,
    "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("user_id", "role_id")
  )`)
  raw.run('INSERT INTO roles (name, guard_name) VALUES (?, ?)', ['admin', 'web'])
  adminRoleId = Number((raw.query('SELECT last_insert_rowid() AS id').get() as { id: number }).id)
  raw.run('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?), (?, ?)', [ADMIN, adminRoleId, OTHER_ADMIN, adminRoleId])

  const owners: Array<[number, number]> = [
    [CODE_TOKEN, ADMIN],
    [PASSWORD_TOKEN, ADMIN],
    [NAMED_TOKEN, ADMIN],
    [OTHER_CODE_TOKEN, OTHER_ADMIN],
    [DEMOTED_CODE_TOKEN, DEMOTED],
  ]
  for (const [tokenId, userId] of owners) {
    raw.run(
      'INSERT INTO oauth_access_tokens (id, token, name, scopes, revoked, user_id, oauth_client_id) VALUES (?, ?, ?, ?, 0, ?, 1)',
      [tokenId, `admin-session-test-${tokenId}`, NAMES[tokenId], '["*"]', userId],
    )
  }
  raw.close()

  // Recorded the way the code step records them.
  await recordAdminSession(CODE_TOKEN, ADMIN)
  await recordAdminSession(OTHER_CODE_TOKEN, OTHER_ADMIN)
  await recordAdminSession(DEMOTED_CODE_TOKEN, DEMOTED)

  ;(Auth as any).user = async () => (signedIn ? { id: signedIn.userId } : undefined)
  ;(Auth as any).currentAccessToken = async () => {
    if (!signedIn || signedIn.tokenId === null)
      return undefined
    return { id: signedIn.tokenId, userId: signedIn.userId, name: NAMES[signedIn.tokenId] }
  }
})

afterAll(() => {
  ;(Auth as any).user = realUser
  ;(Auth as any).currentAccessToken = realCurrentAccessToken

  const raw = openTestDatabase()
  raw.run('DELETE FROM admin_sessions WHERE user_id IN (?, ?, ?)', [ADMIN, OTHER_ADMIN, DEMOTED])
  raw.run('DELETE FROM oauth_access_tokens WHERE user_id IN (?, ?, ?)', [ADMIN, OTHER_ADMIN, DEMOTED])
  raw.run('DELETE FROM user_roles WHERE user_id IN (?, ?, ?)', [ADMIN, OTHER_ADMIN, DEMOTED])
  raw.run('DELETE FROM roles WHERE id = ?', [adminRoleId])
  raw.run('DELETE FROM users WHERE id IN (?, ?, ?)', [ADMIN, OTHER_ADMIN, DEMOTED])
  raw.close()
})

describe('who the admin middleware lets through', () => {
  test('an admin signed in with the password and the emailed code', async () => {
    expect(await gate(ADMIN, CODE_TOKEN)).toEqual({ status: 200, message: 'let through' })
  })

  test('the same admin signed in at the public /login is sent to the admin sign-in', async () => {
    const outcome = await gate(ADMIN, PASSWORD_TOKEN)
    expect(outcome.status).toBe(403)
    expect(outcome.message).toContain('/admin/login')
  })

  test('a token that only carries the admin session name is refused', async () => {
    expect((await gate(ADMIN, NAMED_TOKEN)).status).toBe(403)
  })

  test('an admin request with no token behind it is refused', async () => {
    // currentAccessToken() gives nothing during impersonation, for one.
    expect((await gate(ADMIN, null)).status).toBe(403)
  })

  test('a code session is no longer enough once the role is gone', async () => {
    expect(await gate(DEMOTED, DEMOTED_CODE_TOKEN)).toEqual({ status: 403, message: 'Admin role required.' })
  })

  test('nobody signed in is still a 401', async () => {
    expect((await gate(null, null)).status).toBe(401)
  })
})

describe('the admin session record', () => {
  test('belongs to one user: another admin\'s session does not count for this one', async () => {
    expect(await isAdminSession(OTHER_CODE_TOKEN, OTHER_ADMIN)).toBe(true)
    expect(await isAdminSession(OTHER_CODE_TOKEN, ADMIN)).toBe(false)
  })

  test('cannot be written for a token that does not exist', async () => {
    let failed = false
    try {
      await recordAdminSession(9819999, ADMIN)
    }
    catch {
      failed = true
    }
    expect(failed).toBe(true)
    expect(await isAdminSession(9819999, ADMIN)).toBe(false)
  })

  test('goes when its token is deleted', async () => {
    expect(await isAdminSession(OTHER_CODE_TOKEN, OTHER_ADMIN)).toBe(true)
    const raw = openTestDatabase()
    raw.run('DELETE FROM oauth_access_tokens WHERE id = ?', [OTHER_CODE_TOKEN])
    const left = raw.query('SELECT COUNT(*) AS n FROM admin_sessions WHERE token_id = ?').get(OTHER_CODE_TOKEN) as { n: number }
    raw.close()
    expect(left.n).toBe(0)
    expect(await isAdminSession(OTHER_CODE_TOKEN, OTHER_ADMIN)).toBe(false)
  })
})
