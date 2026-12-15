import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import digestJob from '../../app/Jobs/SendWeeklyDigest'
import { openTestDatabase } from '../helpers/database'
import { delivered, failedDelivery, stubMailSend } from '../helpers/mail'

/**
 * The weekly digest counts what it sent (bench-review#57). Each send is
 * caught on its own, so one bad address cannot stop the run, and the run is
 * recorded in `campaigns` with how many went out: `failed` when none did.
 *
 * `mail.send()` does not throw when a delivery fails, it resolves
 * `{ success: false }`. The job counted every send that did not throw, so
 * with the mail server down it recorded every subscriber as sent.
 */

const JUDGE = 9831
const SUBSCRIBER_EMAIL = 'digest-mail@example.test'
const TEMPLATE = 'weekly-digest'

let reviewId = 0
let restoreMail: (() => void) | null = null

function lastRun(): { status: string, sent_count: number, audience_size: number } | null {
  const raw = openTestDatabase()
  const row = raw.query('SELECT status, sent_count, audience_size FROM campaigns WHERE template = ? ORDER BY id DESC LIMIT 1').get(TEMPLATE) as { status: string, sent_count: number, audience_size: number } | null
  raw.close()
  return row ?? null
}

beforeAll(() => {
  const raw = openTestDatabase()
  raw.run('DELETE FROM judges WHERE id = ?', [JUDGE])
  raw.run('INSERT INTO judges (id, name, created_at) VALUES (?, ?, datetime(\'now\'))', [JUDGE, 'Digest Judge'])
  raw.run(
    'INSERT INTO judge_reviews (title, content, rating, status, judge_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ['A review for the digest', 'Prepared and fair.', 5, 'published', JUDGE, new Date().toISOString()],
  )
  reviewId = Number((raw.query('SELECT last_insert_rowid() AS id').get() as { id: number }).id)
  raw.run('DELETE FROM subscribers WHERE email = ?', [SUBSCRIBER_EMAIL])
  raw.run('INSERT INTO subscribers (email, status, uuid, created_at) VALUES (?, ?, ?, datetime(\'now\'))', [SUBSCRIBER_EMAIL, 'subscribed', randomUUID()])
  raw.close()
})

beforeEach(() => {
  // The job skips a run when one is recorded inside the last six days.
  const raw = openTestDatabase()
  raw.run('DELETE FROM campaigns WHERE template = ?', [TEMPLATE])
  raw.close()
})

afterEach(() => {
  restoreMail?.()
  restoreMail = null
})

afterAll(() => {
  const raw = openTestDatabase()
  raw.run('DELETE FROM campaigns WHERE template = ?', [TEMPLATE])
  raw.run('DELETE FROM subscribers WHERE email = ?', [SUBSCRIBER_EMAIL])
  raw.run('DELETE FROM judge_reviews WHERE id = ?', [reviewId])
  raw.run('DELETE FROM judges WHERE id = ?', [JUDGE])
  raw.close()
})

describe('the weekly digest run record', () => {
  test('delivered: every subscriber counts as sent', async () => {
    const mail = stubMailSend(delivered)
    restoreMail = mail.restore

    await (digestJob as any).handle()

    const run = lastRun()
    expect(run?.status).toBe('sent')
    expect(run?.audience_size).toBeGreaterThan(0)
    expect(run?.sent_count).toBe(run?.audience_size)
    expect(mail.sent.map(m => m.to)).toContain(SUBSCRIBER_EMAIL)
  })

  test('not delivered: nothing counts as sent, and the run is recorded as failed', async () => {
    restoreMail = stubMailSend(failedDelivery).restore

    await (digestJob as any).handle()

    const run = lastRun()
    expect(run?.audience_size).toBeGreaterThan(0)
    expect(run?.sent_count).toBe(0)
    expect(run?.status).toBe('failed')
  })
})
