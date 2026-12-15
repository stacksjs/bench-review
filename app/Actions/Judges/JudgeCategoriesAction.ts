import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { response } from '@stacksjs/router'
import { raw } from 'bun-query-builder'

interface CategoryCountRow {
  practice_area: string | null
  count: number | string
}

/**
 * GET /api/judges/categories — count judges grouped by practice area.
 *
 * Powers the "Explore Categories" sidebar on /reviews without fetching the
 * full 2,740-row /api/judges directory (~890 KB → ~120 bytes).
 */
export default new Action({
  name: 'Judge Categories',
  description: 'Count judges grouped by practice area',
  method: 'GET',
  async handle() {
    const rows = await (db.selectFrom('judges') as any)
      .select([
        'practice_area',
        raw('COUNT(*) as count'),
      ])
      .whereNotNull('practice_area')
      .groupBy('practice_area')
      .execute() as CategoryCountRow[]

    const counts: Record<string, number> = {}
    for (const row of rows) {
      if (!row.practice_area) continue
      counts[row.practice_area] = Number(row.count) || 0
    }

    return response.json({ counts })
  },
})
