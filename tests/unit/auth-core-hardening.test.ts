import { db } from '@stacksjs/database'
import { HttpError } from '@stacksjs/error-handling'
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import {
  ADMIN_MFA_MAX_ATTEMPTS,
  issueAdminLoginCode,
  recordAdminSession,
  verifyAdminLoginCode,
} from '../../app/Helpers/adminMfa'
import { deleteUserOwnedRows, USER_OWNED_TABLES } from '../../app/Helpers/userCascade'
import { assertSameOriginCookieMutation } from '../../app/Support/sameOriginGuard'

const projectRoot = join(import.meta.dir, '../..')

async function insertScratchUser(email: string): Promise<number> {
  const now = new Date().toISOString()
  await db.insertInto('users').values({
    name: 'Auth Hardening Test',
    email,
    password: 'not-a-real-hash-for-login',
    created_at: now,
    updated_at: now,
  } as any).execute()

  const row = await db.selectFrom('users')
    .select(['id'])
    .where('email', '=', email)
    .executeTakeFirst() as { id: number } | undefined

  if (!row?.id)
    throw new Error(`Could not insert scratch user ${email}`)
  return Number(row.id)
}

describe('same-origin cookie mutation guard', () => {
  test('allows safe methods regardless of Origin or Sec-Fetch-Site', () => {
    const req = new Request('https://benchreview.org/api/me', {
      method: 'GET',
      headers: {
        'origin': 'https://evil.example',
        'sec-fetch-site': 'cross-site',
      },
    })
    expect(() => assertSameOriginCookieMutation(req)).not.toThrow()
  })

  test('allows same-origin POST requests', () => {
    const req = new Request('https://benchreview.org/api/me/logout-all', {
      method: 'POST',
      headers: {
        'origin': 'https://benchreview.org',
        'sec-fetch-site': 'same-origin',
      },
    })
    expect(() => assertSameOriginCookieMutation(req)).not.toThrow()
  })

  test('blocks sibling-subdomain same-site mutations', () => {
    const req = new Request('https://benchreview.org/api/admin/users/1/role', {
      method: 'POST',
      headers: {
        'origin': 'https://sub.benchreview.org',
        'sec-fetch-site': 'same-site',
      },
    })
    expect(() => assertSameOriginCookieMutation(req)).toThrow(HttpError)
  })

  test('blocks cross-site and null-origin mutations', () => {
    const cross = new Request('https://benchreview.org/api/me', {
      method: 'DELETE',
      headers: {
        'origin': 'https://attacker.example',
        'sec-fetch-site': 'cross-site',
      },
    })
    expect(() => assertSameOriginCookieMutation(cross)).toThrow(HttpError)

    const sandboxed = new Request('https://benchreview.org/api/me', {
      method: 'DELETE',
      headers: { origin: 'null' },
    })
    expect(() => assertSameOriginCookieMutation(sandboxed)).toThrow(HttpError)
  })

  test('allows proxied requests matching x-forwarded-host and loopback dev proxies', () => {
    const proxied = new Request('http://localhost:4008/api/me/password', {
      method: 'PATCH',
      headers: {
        'origin': 'https://benchreview.org',
        'sec-fetch-site': 'same-origin',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'benchreview.org',
      },
    })
    expect(() => assertSameOriginCookieMutation(proxied)).not.toThrow()

    const devLoopback = new Request('http://localhost:4008/api/me/password', {
      method: 'PATCH',
      headers: {
        'origin': 'http://localhost:4000',
        'sec-fetch-site': 'same-origin',
      },
    })
    expect(() => assertSameOriginCookieMutation(devLoopback)).not.toThrow()

    const evilLocalhostSubdomain = new Request('http://localhost:4008/api/me/password', {
      method: 'PATCH',
      headers: {
        origin: 'http://evil.localhost:4000',
      },
    })
    expect(() => assertSameOriginCookieMutation(evilLocalhostSubdomain)).toThrow(HttpError)
  })

  test('allows non-browser requests without Origin or Sec-Fetch-Site headers', () => {
    const req = new Request('http://localhost:4008/api/me/logout-all', { method: 'POST' })
    expect(() => assertSameOriginCookieMutation(req)).not.toThrow()
  })
})

describe('admin MFA atomic verification', () => {
  test('concurrent valid code submissions succeed at most once', async () => {
    const email = `mfa-replay-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`
    const userId = await insertScratchUser(email)
    try {
      const issued = await issueAdminLoginCode(userId)
      const [a, b] = await Promise.all([
        verifyAdminLoginCode(issued.challenge, issued.code),
        verifyAdminLoginCode(issued.challenge, issued.code),
      ])

      const successes = [a, b].filter(r => r.ok)
      const failures = [a, b].filter(r => !r.ok)
      expect(successes).toHaveLength(1)
      expect(failures).toHaveLength(1)
      expect((failures[0] as { ok: false, reason: string }).reason).toBe('used')
    }
    finally {
      await deleteUserOwnedRows(userId)
      await db.deleteFrom('users').where('id', '=', userId).execute()
    }
  })

  test('concurrent wrong guesses increment atomically and enforce lockout', async () => {
    const email = `mfa-lockout-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`
    const userId = await insertScratchUser(email)
    try {
      const issued = await issueAdminLoginCode(userId)
      const wrongCode = issued.code === '000000' ? '999999' : '000000'

      await Promise.all(
        Array.from({ length: ADMIN_MFA_MAX_ATTEMPTS + 1 }, () => verifyAdminLoginCode(issued.challenge, wrongCode)),
      )

      const row = await db.selectFrom('admin_login_codes')
        .select(['attempts'])
        .where('challenge', '=', issued.challenge)
        .executeTakeFirst() as { attempts: number } | undefined
      expect(Number(row?.attempts)).toBe(ADMIN_MFA_MAX_ATTEMPTS)

      // Even the correct code must be rejected once locked.
      const verdict = await verifyAdminLoginCode(issued.challenge, issued.code)
      expect(verdict).toEqual({ ok: false, reason: 'locked' })
    }
    finally {
      await deleteUserOwnedRows(userId)
      await db.deleteFrom('users').where('id', '=', userId).execute()
    }
  })
})

describe('user deletion cascade with admin MFA rows', () => {
  test('USER_OWNED_TABLES includes admin MFA and admin session tables', () => {
    expect(USER_OWNED_TABLES).toContain('admin_login_codes')
    expect(USER_OWNED_TABLES).toContain('admin_sessions')
  })

  test('deleting a user with admin_login_codes and admin_sessions succeeds under foreign keys', async () => {
    const email = `mfa-delete-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`
    const userId = await insertScratchUser(email)
    const now = new Date().toISOString()

    await issueAdminLoginCode(userId)
    await db.insertInto('oauth_access_tokens').values({
      user_id: userId,
      name: 'admin-session-test',
      token: `test-hash-${userId}-${Date.now()}`,
      revoked: 0,
      created_at: now,
      updated_at: now,
    } as any).execute()

    const tokenRow = await db.selectFrom('oauth_access_tokens')
      .select(['id'])
      .where('user_id', '=', userId)
      .executeTakeFirst() as { id: number } | undefined
    expect(tokenRow?.id).toBeTruthy()

    await recordAdminSession(Number(tokenRow!.id), userId)

    await deleteUserOwnedRows(userId)
    await db.deleteFrom('users').where('id', '=', userId).execute()

    const remainingUser = await db.selectFrom('users').select(['id']).where('id', '=', userId).executeTakeFirst()
    const remainingCode = await db.selectFrom('admin_login_codes').select(['id']).where('user_id', '=', userId).executeTakeFirst()
    const remainingSession = await db.selectFrom('admin_sessions').select(['token_id']).where('user_id', '=', userId).executeTakeFirst()
    expect(remainingUser).toBeUndefined()
    expect(remainingCode).toBeUndefined()
    expect(remainingSession).toBeUndefined()
  })
})

describe('Batch 1 auth action & route contracts', () => {
  test('LogoutEverywhereAction and DeleteAccountAction clear the HttpOnly session cookie', async () => {
    const logoutAll = await Bun.file(join(projectRoot, 'app/Actions/Me/LogoutEverywhereAction.ts')).text()
    const deleteAcct = await Bun.file(join(projectRoot, 'app/Actions/Me/DeleteAccountAction.ts')).text()
    expect(logoutAll).toContain('withClearedSessionCookie')
    expect(deleteAcct).toContain('withClearedSessionCookie')
  })

  test('AdminLoginAction uses withVerifiedCredentials + banned_at and AdminMfaVerifyAction checks banned_at', async () => {
    const adminLogin = await Bun.file(join(projectRoot, 'app/Actions/Admin/Auth/AdminLoginAction.ts')).text()
    const adminMfa = await Bun.file(join(projectRoot, 'app/Actions/Admin/Auth/AdminMfaVerifyAction.ts')).text()
    expect(adminLogin).toContain('Auth.withVerifiedCredentials')
    expect(adminLogin).not.toContain('Auth.login(')
    expect(adminLogin).toContain('banned_at')
    expect(adminMfa).toContain('banned_at')
  })

  test('PATCH /me/password is rate-limited', async () => {
    const apiRoutes = await Bun.file(join(projectRoot, 'routes/api.ts')).text()
    expect(apiRoutes).toMatch(/route\.patch\('\/me\/password'[\s\S]{0,200}throttle:/)
  })
})
