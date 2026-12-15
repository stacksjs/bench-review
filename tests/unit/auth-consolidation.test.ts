import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { judgeAvatarUrl, safeCourtImageUrl, safeJudgeImageUrl } from '../../app/Helpers/safeImageUrl'
import { getRequestAuth, setRequestAuth } from '../../app/Support/authContext'

const projectRoot = join(import.meta.dir, '../..')

async function read(rel: string): Promise<string> {
  return Bun.file(join(projectRoot, rel)).text()
}

describe('per-request auth context cache', () => {
  test('stores and retrieves auth context keyed by request instance without cross-request leakage', () => {
    const reqA = new Request('http://localhost:4008/api/me')
    const reqB = new Request('http://localhost:4008/api/me')

    expect(getRequestAuth(reqA)).toBeUndefined()
    setRequestAuth(reqA, {
      token: 'tok-a',
      via: 'cookie',
      user: { id: 42, email: 'a@example.com', name: 'Alice' },
    })

    expect(getRequestAuth(reqA)).toEqual({
      token: 'tok-a',
      via: 'cookie',
      user: { id: 42, email: 'a@example.com', name: 'Alice' },
    })
    expect(getRequestAuth(reqB)).toBeUndefined()
    expect(getRequestAuth(null)).toBeUndefined()
  })
})

describe('auth consolidation contracts', () => {
  test('client auth store gates public-page expiry, resets signingOut latch, and exposes sessionStatus + isAdminVerified', async () => {
    const src = await read('resources/stores/auth.ts')
    expect(src).toContain('function isProtectedPath(')
    expect(src).toContain('const sessionStatus = state<\'loading\' | \'signed-in\' | \'signed-out\'>(\'loading\')')
    expect(src).toContain('const isAdminVerified = derived<boolean>(')
    expect(src).toContain('setTimeout(() => { signingOut = false }, 500)')
    // Dead duplicate notifications slice and unused getUser helper are gone.
    expect(src).not.toContain('function setNotifications(')
    expect(src).not.toContain('function dismissNotification(')
    expect(src).not.toContain('function getUser(')
  })

  test('BenchHeader waits for verified sessionStatus before starting notifications polling', async () => {
    const src = await read('resources/components/Bench/BenchHeader.stx')
    expect(src).toContain('auth.sessionStatus()')
    expect(src).toContain('status === \'signed-in\' && auth.isAuthenticated()')
  })

  test('admin store and admin login skip redundant /api/admin/me probes when session is not admin-verified', async () => {
    const adminStore = await read('resources/stores/admin.ts')
    const adminLogin = await read('resources/views/admin/login.stx')
    expect(adminStore).toContain('!authStore.isAdminVerified()')
    expect(adminLogin).toContain('!authStore.isAdminVerified()')
  })

  test('guest page guard reads auth-token instead of nonexistent session cookie', async () => {
    const src = await read('middleware/guest.ts')
    expect(src).toContain('cookies?.get?.(\'auth-token\')')
    expect(src).not.toContain('cookies?.get?.(\'session\')')
  })

  test('ReviewForm URL preload is one-shot so Change judge never snaps back', async () => {
    const src = await read('resources/components/Bench/ReviewForm.stx')
    expect(src).toContain('let preloadPending = preloadJudgeId > 0')
    expect(src).toContain('function clearPreloadedJudge(): void')
    expect(src).toContain('@click="judge.set(null); clearPreloadedJudge()"')
  })
})

describe('safe image URL sanitizer', () => {
  test('replaces ORB-blocked Wikimedia judge URLs with deterministic ui-avatars URLs', () => {
    const blocked = 'https://upload.wikimedia.org/wikipedia/commons/thumb/c/c8/Judge_Lewis_A._Kaplan.jpg/800px-Judge_Lewis_A._Kaplan.jpg'
    const fixed = safeJudgeImageUrl(blocked, 'Hon. Lewis A. Kaplan')
    expect(fixed).toBe(judgeAvatarUrl('Hon. Lewis A. Kaplan'))
    expect(fixed).toContain('https://ui-avatars.com/api/?name=Lewis%20A.%20Kaplan')
  })

  test('preserves valid non-Wikimedia judge URLs and falls back on empty values', () => {
    const valid = 'https://images.unsplash.com/photo-1573497019418-b400bb3ab074?w=800'
    expect(safeJudgeImageUrl(valid, 'Hon. Samantha P. Jessner')).toBe(valid)
    expect(safeJudgeImageUrl('', 'Ann L. Aiken')).toContain('Ann%20L.%20Aiken')
    expect(safeJudgeImageUrl(null, null)).toContain('Judge')
  })

  test('replaces ORB-blocked Wikimedia courthouse URLs with local placeholder SVG', () => {
    const blocked = 'https://upload.wikimedia.org/wikipedia/commons/thumb/8/8a/Supreme_Court_Front_Dusk.jpg/1280px-Supreme_Court_Front_Dusk.jpg'
    expect(safeCourtImageUrl(blocked)).toBe('/images/placeholders/court.svg')
    expect(safeCourtImageUrl('/images/custom-court.webp')).toBe('/images/custom-court.webp')
    expect(safeCourtImageUrl(null)).toBeNull()
  })

  test('seeders contain no upload.wikimedia.org URLs', async () => {
    const judgeSeeder = await read('database/seeders/JudgeSeeder.ts')
    const courtSeeder = await read('database/seeders/CourtHouseSeeder.ts')
    expect(judgeSeeder).not.toContain('upload.wikimedia.org')
    expect(courtSeeder).not.toContain('upload.wikimedia.org')
  })
})
