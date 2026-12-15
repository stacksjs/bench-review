import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { notifyModeratorsOfFlag, notifyModeratorsOfJudgeSubmission } from '../../app/Helpers/notifyModerators'
import { openTestDatabase } from '../helpers/database'
import { captureReports, delivered, failedDelivery, stubMailSend } from '../helpers/mail'

/**
 * Moderator alerts are best effort: a flag or a judge submission must not
 * fail because its alert did. But an alert that did not go out is reported,
 * because a threat nobody was told about sits unseen in the queue.
 *
 * `mail.send()` does not throw when a delivery fails, it resolves
 * `{ success: false }`. Each alert's `.catch()` waited for a throw, so an
 * undelivered alert was never reported.
 */

const MODERATOR = 9841
const MODERATOR_EMAIL = 'moderator-alert-mail@example.test'
const NO_SUCH_REVIEW = 984100

let createdRoleId: number | null = null
let restoreMail: (() => void) | null = null
let reports: { messages: string[], restore: () => void } | null = null

const FAILURE = 'Email sending failed: connect ECONNREFUSED 127.0.0.1:9'

beforeAll(() => {
  const raw = openTestDatabase()
  raw.run('DELETE FROM users WHERE id = ?', [MODERATOR])
  raw.run('INSERT INTO users (id, name, email, created_at) VALUES (?, ?, ?, datetime(\'now\'))', [MODERATOR, 'Alert Moderator', MODERATOR_EMAIL])

  // Role grants live in the framework's `user_roles`, which this app's own
  // migrations do not create. Same shape as tests/feature/admin-session.test.ts.
  raw.run(`CREATE TABLE IF NOT EXISTS "user_roles" (
    "user_id" INTEGER NOT NULL,
    "role_id" INTEGER NOT NULL,
    "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("user_id", "role_id")
  )`)
  // The alerts go to the first role named `admin`.
  let roleId = (raw.query('SELECT id FROM roles WHERE name = ? ORDER BY id LIMIT 1').get('admin') as { id: number } | null)?.id
  if (!roleId) {
    raw.run('INSERT INTO roles (name, guard_name) VALUES (?, ?)', ['admin', 'web'])
    roleId = Number((raw.query('SELECT last_insert_rowid() AS id').get() as { id: number }).id)
    createdRoleId = roleId
  }
  raw.run('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)', [MODERATOR, roleId])
  raw.close()
})

afterEach(() => {
  restoreMail?.()
  restoreMail = null
  reports?.restore()
  reports = null
})

afterAll(() => {
  const raw = openTestDatabase()
  raw.run('DELETE FROM user_roles WHERE user_id = ?', [MODERATOR])
  if (createdRoleId)
    raw.run('DELETE FROM roles WHERE id = ?', [createdRoleId])
  raw.run('DELETE FROM users WHERE id = ?', [MODERATOR])
  raw.close()
})

describe('moderator alerts', () => {
  test('delivered: the moderator is mailed, and nothing is reported', async () => {
    const mail = stubMailSend(delivered)
    restoreMail = mail.restore
    reports = captureReports()

    await notifyModeratorsOfFlag(NO_SUCH_REVIEW, 'threat')
    await notifyModeratorsOfJudgeSubmission(NO_SUCH_REVIEW, 'Judge Alert Test')

    expect(mail.sent.filter(m => m.to === MODERATOR_EMAIL)).toHaveLength(2)
    expect(reports.messages.filter(m => m.startsWith('[mail.moderator-'))).toEqual([])
  })

  test('a flag alert that was not delivered is reported', async () => {
    restoreMail = stubMailSend(failedDelivery).restore
    reports = captureReports()

    await notifyModeratorsOfFlag(NO_SUCH_REVIEW, 'threat')

    expect(reports.messages).toContain(`[mail.moderator-flag-alert] ${FAILURE}`)
  })

  test('a judge submission alert that was not delivered is reported', async () => {
    restoreMail = stubMailSend(failedDelivery).restore
    reports = captureReports()

    await notifyModeratorsOfJudgeSubmission(NO_SUCH_REVIEW, 'Judge Alert Test')

    expect(reports.messages).toContain(`[mail.moderator-submission-alert] ${FAILURE}`)
  })
})
