import * as email from '@stacksjs/email'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

/**
 * The framework's suppression list, the `email_suppressions` table.
 * `mail.send()` checks each message's recipient against it and refuses an
 * address that bounced, complained, unsubscribed or was blocked by hand.
 * Bench had no such table, so the framework warned that none of that was
 * honoured, logged a failed query on every send, and dropped every
 * suppression it was asked to record.
 *
 * Mail here goes to the framework's capture driver, which keeps messages in
 * memory: nothing is delivered.
 */

const BOUNCED = 'suppressed-bounce@example.test'
const FINE = 'not-suppressed@example.test'

const mail = (email as any).mail
let previousDriver = ''
let previousSend: unknown

beforeAll(() => {
  // This file needs the real `mail.send`, which is where the suppression
  // check lives. Other files stub it, and two leave their stub in place, so
  // the real method goes in by name and the previous one comes back after.
  previousSend = mail.send
  mail.send = email.Mail.prototype.send
  previousDriver = mail.fake()
})

afterAll(async () => {
  mail.restoreDriver(previousDriver)
  mail.send = previousSend
  await email.unsuppress(BOUNCED, 'bounce')
})

describe('the email suppression list', () => {
  test('a recorded bounce is kept', async () => {
    await email.suppress(BOUNCED, 'bounce', 'Mailbox does not exist')
    expect(await email.isSuppressed(BOUNCED)).toBe(true)
  })

  test('recording the same bounce twice is not an error', async () => {
    await email.suppress(BOUNCED, 'bounce', 'Mailbox does not exist')
    await email.suppress(BOUNCED, 'bounce', 'Mailbox does not exist')
    expect(await email.getSuppressions(BOUNCED)).toHaveLength(1)
  })

  test('mail to a suppressed address is refused, and nothing is sent', async () => {
    await email.suppress(BOUNCED, 'bounce', 'Mailbox does not exist')

    const result = await mail.send({ to: BOUNCED, subject: 'Hello', text: 'Hello' })
    expect(result).toEqual({ success: false, message: 'suppressed:bounce', provider: 'suppression' })
  })

  test('mail to any other address still goes', async () => {
    const result = await mail.send({ to: FINE, subject: 'Hello', text: 'Hello' })
    expect(result.success).toBe(true)
  })
})
