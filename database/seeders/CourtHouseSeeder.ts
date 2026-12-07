import { db, Seeder } from '@stacksjs/database'

/**
 * Fixed-data seeder for `court_houses`.
 *
 * These are the real-world courts the app expects to exist in every
 * environment. Small on purpose — covers the courts the JudgeSeeder
 * references. Add more as bench-review's coverage grows; keep this
 * file as the single source of truth for "courts we want in
 * prod-like demos".
 *
 * Why raw `db.insertInto` instead of `CourtHouse.create()`:
 * `defineModel`'s `create()` doesn't auto-translate camelCase model
 * attributes (`zipCode`) to snake_case DB columns (`zip_code`), and
 * the model's attribute filter strips unknown keys. Same path the
 * factory seeder takes — see `core/database/src/seeder.ts`.
 *
 * Idempotent: each row keys on `name`, so re-running `./buddy seed`
 * doesn't duplicate.
 */

/**
 * What the CourtListener ingest (`scripts/ingest-courtlistener.ts`) calls the
 * courts this seeder also knows, keyed by the name used here.
 *
 * The two were written at different times and name the same court two ways:
 * this file names the building, the ingest names the court that sits in it.
 * Without this map a database that has both ends up with the Ninth Circuit
 * twice, and its judges split across two profiles.
 *
 * The two state courts are absent on purpose. The ingest is federal only, so
 * nothing it creates can collide with them.
 */
export const INGESTED_COURT_NAMES: Record<string, string> = {
  'US Court of Appeals for the Ninth Circuit': 'Court of Appeals for the Ninth Circuit',
  'Daniel Patrick Moynihan US Courthouse': 'District Court, S.D. New York',
  'E. Barrett Prettyman United States Courthouse': 'District Court, District of Columbia',
}

/** The row for a fixture courthouse, under whichever of its two names it exists. */
export async function findFixtureCourtHouseId(name: string): Promise<number | undefined> {
  for (const candidate of [INGESTED_COURT_NAMES[name], name]) {
    if (!candidate)
      continue
    const row = await db.selectFrom('court_houses' as any)
      .select(['id'] as any)
      .where('name' as any, '=', candidate)
      .executeTakeFirst() as { id: number } | undefined
    if (row?.id)
      return row.id
  }
  return undefined
}

export default class CourtHouseSeeder extends Seeder {
  static order = 40

  async run(): Promise<void> {
    // Lat/lng pairs are real building-level coordinates. The
    // /court-houses/:id/profile map renders these via Leaflet + OSM
    // tiles — wrong coords would land the marker on a sidewalk
    // somewhere unrelated.
    const rows = [
      {
        name: 'Supreme Court of the United States',
        image: 'https://upload.wikimedia.org/wikipedia/commons/thumb/8/8a/Supreme_Court_Front_Dusk.jpg/1280px-Supreme_Court_Front_Dusk.jpg',
        address: '1 First Street NE',
        city: 'Washington',
        state: 'DC',
        zip_code: '20543',
        latitude: 38.8906,
        longitude: -77.0044,
      },
      {
        name: 'US Court of Appeals for the Ninth Circuit',
        image: 'https://upload.wikimedia.org/wikipedia/commons/thumb/c/c4/James_R._Browning_United_States_Courthouse.jpg/1280px-James_R._Browning_United_States_Courthouse.jpg',
        address: '95 Seventh Street',
        city: 'San Francisco',
        state: 'CA',
        zip_code: '94103',
        latitude: 37.7811,
        longitude: -122.4140,
      },
      {
        name: 'Stanley Mosk Courthouse',
        image: 'https://upload.wikimedia.org/wikipedia/commons/thumb/e/e9/Stanley_Mosk_Courthouse.jpg/1280px-Stanley_Mosk_Courthouse.jpg',
        address: '111 North Hill Street',
        city: 'Los Angeles',
        state: 'CA',
        zip_code: '90012',
        latitude: 34.0552,
        longitude: -118.2429,
      },
      {
        name: 'New York County Supreme Court',
        image: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/4b/NY_Supreme_Court_60_Centre_Street.jpg/1280px-NY_Supreme_Court_60_Centre_Street.jpg',
        address: '60 Centre Street',
        city: 'New York',
        state: 'NY',
        zip_code: '10007',
        latitude: 40.7144,
        longitude: -74.0017,
      },
      {
        name: 'Daniel Patrick Moynihan US Courthouse',
        image: 'https://upload.wikimedia.org/wikipedia/commons/thumb/0/04/Daniel_Patrick_Moynihan_United_States_Courthouse.jpg/1280px-Daniel_Patrick_Moynihan_United_States_Courthouse.jpg',
        address: '500 Pearl Street',
        city: 'New York',
        state: 'NY',
        zip_code: '10007',
        latitude: 40.7146,
        longitude: -74.0026,
      },
      {
        name: 'E. Barrett Prettyman United States Courthouse',
        image: 'https://upload.wikimedia.org/wikipedia/commons/thumb/5/5e/E._Barrett_Prettyman_Federal_Courthouse.jpg/1280px-E._Barrett_Prettyman_Federal_Courthouse.jpg',
        address: '333 Constitution Avenue NW',
        city: 'Washington',
        state: 'DC',
        zip_code: '20001',
        latitude: 38.8938,
        longitude: -77.0151,
      },
    ]

    // Upsert by name: if the row already exists, update its columns
    // (so adding lat/lng to this seeder backfills existing DBs without
    // requiring `./buddy seed --fresh`). New rows get inserted.
    for (const row of rows) {
      const ingestedName = INGESTED_COURT_NAMES[row.name]
      const ingested = ingestedName
        ? await db.selectFrom('court_houses' as any)
          .selectAll()
          .where('name' as any, '=', ingestedName)
          .executeTakeFirst() as Record<string, unknown> | undefined
        : undefined

      if (ingested) {
        // The ingest got here first. Keep its row and its name, and add only
        // what it lacks: it carries no address or image at all, and what it
        // does carry (the coordinate and city from the geodata script) was
        // verified there and is not this seeder's to replace.
        const missing: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(row)) {
          const current = ingested[key]
          if (key !== 'name' && (current === null || current === undefined || current === ''))
            missing[key] = value
        }
        if (Object.keys(missing).length > 0) {
          await db.updateTable('court_houses' as any)
            .set(missing as any)
            .where('id' as any, '=', ingested.id as number)
            .execute()
        }
        continue
      }

      const existing = await db.selectFrom('court_houses' as any)
        .select(['id'] as any)
        .where('name' as any, '=', row.name)
        .executeTakeFirst() as { id: number } | undefined

      if (existing) {
        await db.updateTable('court_houses' as any)
          .set(row as any)
          .where('id' as any, '=', existing.id)
          .execute()
      }
      else {
        await db.insertInto('court_houses' as any).values(row as any).execute()
      }
    }
  }
}
