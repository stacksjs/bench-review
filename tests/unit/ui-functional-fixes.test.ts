import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

const projectRoot = join(import.meta.dir, '../..')

async function read(rel: string): Promise<string> {
  return Bun.file(join(projectRoot, rel)).text()
}

describe('Batch 3 UI functional & mobile fixes', () => {
  test('zero inert legacy color classes remain in resources/', async () => {
    const offending: string[] = []
    const pattern = /\b(?:softBrown|soft-brown|deep-brown|off-gray)\b/
    for await (const file of new Bun.Glob('resources/**/*.{stx,ts,css}').scan({ cwd: projectRoot })) {
      const content = await read(file)
      if (pattern.test(content))
        offending.push(file)
    }
    expect(offending).toEqual([])
  })

  test('JudgeTabs, CourtTabs, reviews/index, and AdminShell do not hide navigation on mobile', async () => {
    const judgeTabs = await read('resources/components/Bench/Judge/JudgeTabs.stx')
    const courtTabs = await read('resources/components/Bench/Court/CourtTabs.stx')
    const reviewsIndex = await read('resources/views/reviews/index.stx')
    const adminShell = await read('resources/components/Bench/Admin/AdminShell.stx')

    expect(judgeTabs).not.toContain('hidden sm:block')
    expect(judgeTabs).toContain('overflow-x-auto')
    expect(courtTabs).not.toContain('hidden sm:block')
    expect(courtTabs).toContain('overflow-x-auto')
    expect(reviewsIndex).not.toContain('hidden lg:block')
    expect(adminShell).toContain('to="/admin/flags"')
    expect(adminShell).toContain('admin-mobile-nav')
  })

  test('visible rendering regressions stay fixed across directory, search, reviews, and header', async () => {
    const judgeDir = await read('resources/components/Bench/Judge/JudgeDirectory.stx')
    const searchView = await read('resources/components/Bench/SearchView.stx')
    const reviewsFeed = await read('resources/components/Bench/ReviewsFeed.stx')
    const judgeReviews = await read('resources/components/Bench/Judge/Reviews.stx')
    const courtJudges = await read('resources/components/Bench/Court/CourtJudges.stx')
    const benchHeader = await read('resources/components/Bench/BenchHeader.stx')
    const profileHeader = await read('resources/components/Bench/Judge/ProfileHeader.stx')

    expect(judgeDir).toContain('judge._reviewLabel')
    expect(searchView).not.toContain('&quot;')
    expect(reviewsFeed).toContain('context_line:')
    expect(judgeReviews).toContain('x-html="review.content"')
    expect(courtJudges).toContain('resolveCourtId')
    expect(courtJudges).toContain('departmentFilter')
    expect(benchHeader).toContain('highlightedJudgeResults')
    expect(benchHeader).toContain('highlightedCourtResults')
    expect(profileHeader).toContain('x-to="reviewHref"')
  })
})
