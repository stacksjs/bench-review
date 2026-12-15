import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

const projectRoot = join(import.meta.dir, '../..')

async function read(rel: string): Promise<string> {
  return Bun.file(join(projectRoot, rel)).text()
}

describe('Batch 4 UI polish, a11y, and STX hygiene', () => {
  test('window.prompt is gone from resources/ and config/ui.ts, replaced by ConfirmHost prompt mode', async () => {
    const uiConfig = await read('config/ui.ts')
    expect(uiConfig).not.toContain('window.prompt')

    const confirmStore = await read('resources/stores/confirm.ts')
    const confirmHost = await read('resources/components/Bench/ConfirmHost.stx')
    expect(confirmStore).toContain('function prompt(')
    expect(confirmHost).toContain('bench-confirm-input')

    for (const table of [
      'resources/components/Bench/Admin/CommentsTable.stx',
      'resources/components/Bench/Admin/CredentialsTable.stx',
      'resources/components/Bench/Admin/JudgeSubmissionsTable.stx',
    ]) {
      const src = await read(table)
      expect(src).not.toContain('window.prompt')
      expect(src).toContain('confirmStore.prompt(')
    }
  })

  test('no third-party avatar requests remain in SettingsView or ReviewsFeed', async () => {
    const settings = await read('resources/components/Bench/Settings/SettingsView.stx')
    const feed = await read('resources/components/Bench/ReviewsFeed.stx')
    expect(settings).not.toContain('ui-avatars.com')
    expect(feed).not.toContain('gravatar.com')
  })

  test('ArticleView uses CSS scroll progress and accessible cloaked report modal', async () => {
    const article = await read('resources/components/Bench/ArticleView.stx')
    expect(article).toContain('animation-timeline: scroll(root block)')
    expect(article).not.toContain('document.documentElement')
    expect(article).toContain('x-aria-pressed="liked ? \'true\' : \'false\'"')
    expect(article).toContain('role="dialog"')
    expect(article).toContain(':show="flagOpen"')
  })

  test('header, admin layout, tables, and toast meet layout and a11y standards', async () => {
    const header = await read('resources/components/Bench/BenchHeader.stx')
    const adminLayout = await read('resources/layouts/admin.stx')
    const usersTable = await read('resources/components/Bench/Admin/UsersTable.stx')
    const toastHost = await read('resources/components/Bench/ToastHost.stx')

    expect(header).toContain('navIsActive(')
    expect(header).toContain('max-w-7xl')
    expect(header).not.toContain('Judge Review')
    expect(header).not.toContain('Find CourtHouses')
    expect(adminLayout).toContain('href="#main"')
    expect(adminLayout).toContain('id="main"')
    expect(usersTable).toContain('overflow-x-auto')
    expect(toastHost).toContain('aria-label="Dismiss notification"')
  })

  test('error pages and paywall are branded and stray files are removed', async () => {
    const p403 = await read('resources/layouts/403.stx')
    const p404 = await read('resources/layouts/404.stx')
    const paywall = await read('resources/views/paywall.stx')

    expect(p403).toContain('Bench Review')
    expect(p403).not.toContain('Your App')
    expect(p403).not.toContain('support@example.com')
    expect(p403).not.toContain('100vh')
    expect(p404).toContain('Bench Review')
    expect(p404).not.toContain('background-auth.jpg')
    expect(paywall).not.toContain('/dashboard')

    for (const stray of [
      'resources/views/profile/index.stx.bak2',
      'resources/components/Bench/Article/Comments.stx',
      'resources/components/Bench/Feed.stx',
      'resources/components/Bench/BlurReview.stx',
      'resources/components/Modal/PricingModal.stx',
    ]) {
      expect(await Bun.file(join(projectRoot, stray)).exists()).toBe(false)
    }
  })
})
