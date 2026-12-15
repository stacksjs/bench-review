import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { SEO_PAGES } from '~/app/Helpers/seoPages'

const projectRoot = join(import.meta.dir, '../..')

async function read(rel: string): Promise<string> {
  return Bun.file(join(projectRoot, rel)).text()
}

describe('Yelp-style homepage review feed', () => {
  test('index.stx and home.stx both render HomeFeed instead of Coming Soon', async () => {
    const indexView = await read('resources/views/index.stx')
    const homeView = await read('resources/views/home.stx')
    const comingSoonView = await read('resources/views/coming-soon.stx')

    expect(indexView).toContain('@extends(\'layouts/default\')')
    expect(indexView).toContain('@include(\'Bench/HomeFeed\')')
    expect(indexView).not.toContain('BenchComingSoon')
    expect(homeView).toContain('@include(\'Bench/HomeFeed\')')
    expect(comingSoonView).toContain('@include(\'Bench/BenchComingSoon\')')
  })

  test('SEO_PAGES registers canonical root metadata for index.html and home.html', () => {
    expect(SEO_PAGES['index.html']?.path).toBe('/')
    expect(SEO_PAGES['home.html']?.path).toBe('/')
  })

  test('HomeFeed provides search, category filters, sort controls, reactions, and discovery sidebar', async () => {
    const feed = await read('resources/components/Bench/HomeFeed.stx')

    expect(feed).toContain('Recent Activity')
    expect(feed).toContain('t(\'home.welcome_back\', { name: firstName() })')
    expect(feed).toContain('selectCategory(\'civil\')')
    expect(feed).toContain('setSort(\'recent\')')
    expect(feed).toContain('setSort(\'helpful\')')
    expect(feed).toContain('toggleLike(review.id)')
    expect(feed).toContain('Trending this week')
    expect(feed).toContain('Top reviewers')
    expect(feed).toContain('onJudgeImgError($event)')
  })
})
