import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, test } from 'bun:test'
import welcomeAction from '../../app/Actions/SendWelcomeEmail'
import welcomeJob from '../../app/Jobs/SendWelcomeEmail'
import { sendSubscriptionConfirmation } from '../../app/Mail/SubscriptionConfirmation'
import { delivered, failedDelivery, stubMailSend } from '../helpers/mail'

/**
 * The subscription confirmation and the welcome email fail when the mail was
 * not delivered, so whoever is waiting on them can tell: SubscriberEmailAction
 * logs a confirmation that failed, the `user:registered` event logs a
 * listener that threw, and the queue retries a job that threw.
 *
 * `mail.send()` does not throw when a delivery fails, it resolves
 * `{ success: false }`. All three resolved as if the mail had gone.
 */

const TO = 'welcome-mail@example.test'
const FAILURE = 'Email sending failed: connect ECONNREFUSED 127.0.0.1:9'

let restoreMail: (() => void) | null = null

afterEach(() => {
  restoreMail?.()
  restoreMail = null
})

describe('the subscription confirmation', () => {
  test('delivered: resolves, and the mail went to the subscriber', async () => {
    const mail = stubMailSend(delivered)
    restoreMail = mail.restore

    await sendSubscriptionConfirmation({ to: TO, subscriberUuid: randomUUID() })
    expect(mail.sent.map(m => m.to)).toEqual([[TO]])
  })

  test('not delivered: rejects', async () => {
    restoreMail = stubMailSend(failedDelivery).restore

    await expect(sendSubscriptionConfirmation({ to: TO, subscriberUuid: randomUUID() })).rejects.toThrow(FAILURE)
  })
})

describe('the welcome email listener', () => {
  test('delivered: says it was sent', async () => {
    restoreMail = stubMailSend(delivered).restore

    expect(await (welcomeAction as any).handle({ to: TO, name: 'New Member' })).toEqual({ success: true, message: `Welcome email sent to ${TO}` })
  })

  test('not delivered: throws, so the event logs a failed listener', async () => {
    restoreMail = stubMailSend(failedDelivery).restore

    await expect((welcomeAction as any).handle({ to: TO, name: 'New Member' })).rejects.toThrow(FAILURE)
  })
})

describe('the welcome email job', () => {
  test('delivered: resolves, and the mail went to the new member', async () => {
    const mail = stubMailSend(delivered)
    restoreMail = mail.restore

    await (welcomeJob as any).handle({ email: TO, name: 'New Member' })
    expect(mail.sent.map(m => m.to)).toEqual([TO])
  })

  test('not delivered: throws, so the queue retries it', async () => {
    restoreMail = stubMailSend(failedDelivery).restore

    await expect((welcomeJob as any).handle({ email: TO, name: 'New Member' })).rejects.toThrow(FAILURE)
  })
})
