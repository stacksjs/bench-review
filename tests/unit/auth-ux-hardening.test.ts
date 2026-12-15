import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { ADMIN_SESSION_TTL_MINUTES } from '../../app/Actions/Admin/Auth/AdminMfaVerifyAction'
import { gates } from '../../app/Gates'

const projectRoot = join(import.meta.dir, '../..')

async function read(rel: string): Promise<string> {
  return Bun.file(join(projectRoot, rel)).text()
}

describe('Batch 2 admin auth & session contracts', () => {
  test('admin sessions cap TTL at 8 hours without refresh tokens and pass expiresIn to cookie', async () => {
    expect(ADMIN_SESSION_TTL_MINUTES).toBe(480)
    const src = await read('app/Actions/Admin/Auth/AdminMfaVerifyAction.ts')
    expect(src).toContain('expiresInMinutes: ADMIN_SESSION_TTL_MINUTES')
    expect(src).toContain('withRefreshToken: false')
    expect(src).toContain('String(result.token), 200, result.expiresIn')
  })

  test('GET /admin/me route is registered behind auth and admin middleware', async () => {
    const api = await read('routes/api.ts')
    expect(api).toMatch(/route\.get\('\/admin\/me',\s*'Actions\/Admin\/Auth\/AdminMeAction'\)[\s\S]{0,160}\.middleware\('auth'\)[\s\S]{0,60}\.middleware\('admin'\)/)
  })

  test('ToggleRoleAction clears admin sessions/codes on demotion and writes audit log', async () => {
    const src = await read('app/Actions/Admin/Users/ToggleRoleAction.ts')
    expect(src).toContain('admin_sessions')
    expect(src).toContain('admin_login_codes')
    expect(src).toContain('logModeration(')
  })

  test('access-admin gate no longer grants access by @stacksjs.org email domain', async () => {
    const allowed = await gates['access-admin']({ id: 99999999, email: 'random@stacksjs.org' } as any)
    expect(allowed).toBe(false)
    const src = await read('app/Gates.ts')
    expect(src).not.toContain('@stacksjs.org')
  })
})

describe('Batch 2 auth store & view UX contracts', () => {
  test('auth store fixes exempt paths, handles requires_two_factor, and exposes requireGuest + signInUrl', async () => {
    const src = await read('resources/stores/auth.ts')
    expect(src).toContain('/api/auth/password/forgot')
    expect(src).toContain('/api/auth/password/reset')
    expect(src).toContain('/api/admin/auth/mfa')
    expect(src).not.toContain('/api/auth/forgot-password')
    expect(src).not.toContain('/api/auth/reset-password')
    expect(src).toContain('requires_two_factor')
    expect(src).toContain('function requireGuest')
    expect(src).toContain('function signInUrl')
    expect(src).toContain('serverEndsAt ?? readUserCookie()?.endsAt')
  })

  test('admin store uses /api/admin/me and avoids double navigation on signOut', async () => {
    const src = await read('resources/stores/admin.ts')
    expect(src).toContain('/api/admin/me')
    expect(src).not.toContain('/api/admin/users?q=')
    expect(src).not.toContain('window.location.assign')
    expect(src).toContain('logout(\'/admin/login\')')
  })

  test('guest auth views call requireGuest and cloak submitError with :show + display:none', async () => {
    const login = await read('resources/views/login.stx')
    const register = await read('resources/views/register.stx')
    const forgot = await read('resources/views/forgot-password.stx')
    const reset = await read('resources/views/reset-password.stx')
    const adminLogin = await read('resources/views/admin/login.stx')

    expect(login).toContain('auth.requireGuest()')
    expect(register).toContain('auth.requireGuest()')

    for (const view of [login, register, forgot, reset, adminLogin]) {
      expect(view).toContain(':show="submitError"')
      expect(view).not.toContain('x-class="submitError()')
    }

    expect(reset).toContain(':show="showInvalidLink"')
    expect(register).toContain('autocomplete="new-password"')
    expect(register).not.toContain('-webkit-text-security')
  })
})
