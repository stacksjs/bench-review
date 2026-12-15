import { Auth } from '@stacksjs/auth'
import { config } from '@stacksjs/config'
import { runWithRequest } from '@stacksjs/router'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import adminLoginAction from '../../app/Actions/Admin/Auth/AdminLoginAction'
import { openTestDatabase } from '../helpers/database'
import { delivered, failedDelivery, stubMailSend } from '../helpers/mail'

/**
 * The admin sign-in code has to arrive (bench-review#56). A code nobody
 * received is not a second factor anybody satisfied, so when the mail is not
 * delivered the action answers 503 instead of a challenge. Local development
 * is the exception: there it prints the code, so the panel can still be
 * signed in to without a mail server.
 *
 * `mail.send()` does not throw when a delivery fails, it resolves
 * `{ success: false }`. The action waited for a throw, so with the mail
 * server down it answered as if the code had been sent, and printed nothing.
 */

const ADMIN = 9821
const ADMIN_EMAIL = 'admin-login-mail@example.test'

const realWithVerifiedCredentials = (Auth as any).withVerifiedCredentials
const realEnv = (config as any).app.env

let createdRoleId: number | null = null
let restoreMail: (() => void) | null = null

async function signIn(): Promise<{ status: number, body: any }> {
  const fields = { email: ADMIN_EMAIL, password: 'not-checked-in-this-file' }
  const req = {
    url: 'http://localhost:4008/api/admin/auth/login',
    method: 'POST',
    headers: new Headers(),
    params: {},
    query: fields,
    get: (k: string) => (fields as any)[k],
    all: () => fields,
  }
  const res: any = await runWithRequest(req as any, () => (adminLoginAction as any).handle(req))
  const status = typeof res?.status === 'number' ? res.status : 200
  let body: any = null
  try { body = typeof res?.json === 'function' ? await res.json() : res }
  catch { body = res }
  return { status, body }
}

beforeAll(() => {
  const raw = openTestDatabase()
  raw.run('DELETE FROM users WHERE id = ?', [ADMIN])
  raw.run('INSERT INTO users (id, name, email, created_at) VALUES (?, ?, ?, datetime(\'now\'))', [ADMIN, 'Mail Admin', ADMIN_EMAIL])

  // Role grants live in the framework's `user_roles`, which this app's own
  // migrations do not create. Same shape as tests/feature/admin-session.test.ts.
  raw.run(`CREATE TABLE IF NOT EXISTS "user_roles" (
    "user_id" INTEGER NOT NULL,
    "role_id" INTEGER NOT NULL,
    "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("user_id", "role_id")
  )`)
  let roleId = (raw.query('SELECT id FROM roles WHERE name = ?').get('admin') as { id: number } | null)?.id
  if (!roleId) {
    raw.run('INSERT INTO roles (name, guard_name) VALUES (?, ?)', ['admin', 'web'])
    roleId = Number((raw.query('SELECT last_insert_rowid() AS id').get() as { id: number }).id)
    createdRoleId = roleId
  }
  raw.run('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)', [ADMIN, roleId])
  raw.close()

  // The password check is the framework's, and not what this file is about.
  ;(Auth as any).withVerifiedCredentials = async (_creds: unknown, issue: (user: any) => Promise<any>) => {
    return await issue({ id: ADMIN, email: ADMIN_EMAIL })
  }
})

afterEach(() => {
  restoreMail?.()
  restoreMail = null
  ;(config as any).app.env = realEnv
})

afterAll(() => {
  ;(Auth as any).withVerifiedCredentials = realWithVerifiedCredentials

  const raw = openTestDatabase()
  raw.run('DELETE FROM admin_login_codes WHERE user_id = ?', [ADMIN])
  raw.run('DELETE FROM user_roles WHERE user_id = ?', [ADMIN])
  if (createdRoleId)
    raw.run('DELETE FROM roles WHERE id = ?', [createdRoleId])
  raw.run('DELETE FROM users WHERE id = ?', [ADMIN])
  raw.close()
})

describe('the admin sign-in code email', () => {
  test('delivered: the answer is the challenge, and the code went to the account', async () => {
    const mail = stubMailSend(delivered)
    restoreMail = mail.restore
    ;(config as any).app.env = 'production'

    const { status, body } = await signIn()
    expect(status).toBe(200)
    expect(body.mfa_required).toBe(true)
    expect(typeof body.challenge).toBe('string')
    expect(mail.sent.map(m => m.to)).toEqual([ADMIN_EMAIL])
  })

  test('not delivered, outside development: 503, and no challenge', async () => {
    restoreMail = stubMailSend(failedDelivery).restore
    ;(config as any).app.env = 'production'

    const { status, body } = await signIn()
    expect(status).toBe(503)
    expect(body.error).toBe('Could not send your login code. Try again shortly.')
    expect(body.challenge).toBeUndefined()
  })

  test('not delivered, in local development: the code is printed instead', async () => {
    restoreMail = stubMailSend(failedDelivery).restore
    ;(config as any).app.env = 'local'

    const warned: string[] = []
    const realWarn = console.warn
    console.warn = (...args: unknown[]) => { warned.push(args.map(String).join(' ')) }
    try {
      const { status, body } = await signIn()
      expect(status).toBe(200)
      expect(body.mfa_required).toBe(true)
    }
    finally {
      console.warn = realWarn
    }
    expect(warned.some(line => /DEV ONLY .* login code for admin-login-mail@example\.test is \d{6}$/.test(line))).toBe(true)
  })

  test('suspended admin: 403 and no login code emailed', async () => {
    const mail = stubMailSend(delivered)
    restoreMail = mail.restore
    ;(config as any).app.env = 'production'

    const raw = openTestDatabase()
    raw.run('UPDATE users SET banned_at = datetime(\'now\') WHERE id = ?', [ADMIN])
    raw.close()

    try {
      const { status, body } = await signIn()
      expect(status).toBe(403)
      expect(body.error).toContain('suspended')
      expect(mail.sent).toHaveLength(0)
    }
    finally {
      const reset = openTestDatabase()
      reset.run('UPDATE users SET banned_at = NULL WHERE id = ?', [ADMIN])
      reset.close()
    }
  })
})
