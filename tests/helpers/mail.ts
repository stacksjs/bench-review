import process from 'node:process'
import * as email from '@stacksjs/email'
import { log } from '@stacksjs/logging'

/**
 * Stand-ins for `mail.send()` in tests.
 *
 * `mail.send()` does not throw when a delivery fails. The driver catches the
 * error and resolves `{ success: false }`, worded the way `failedDelivery`
 * words it: this is what the SMTP driver answered for a refused connection
 * (stacks 0.75.800, and 0.75.755 before it). A stub that throws instead
 * tests a failure the real mailer never produces.
 */

export type SentMessage = Record<string, any>

export function failedDelivery(): { success: false, message: string, provider: string } {
  return { success: false, message: 'Email sending failed: connect ECONNREFUSED 127.0.0.1:9', provider: 'smtp' }
}

export function delivered(): { success: true, message: string, provider: string, messageId: string } {
  return { success: true, message: 'Email sent successfully', provider: 'stub', messageId: 'stub-message-id' }
}

/**
 * Make `mail.send()` resolve with what `result` returns, and record each
 * message it was given. `mail.sendOrFail()` calls `mail.send()`, so this
 * stands in for both. Call `restore` when the test is done.
 *
 * `restore` puts the previous `send` back by assignment. `mail` is a Proxy
 * that forwards reads and writes to the real instance, so `delete` and
 * `hasOwnProperty` only see the Proxy's own empty object: a stub removed
 * with `delete` stays installed for every test file that runs after.
 */
export function stubMailSend(result: () => unknown): { sent: SentMessage[], restore: () => void } {
  const mail = (email as any).mail
  const previous = mail.send
  const sent: SentMessage[] = []
  mail.send = async (message: SentMessage) => {
    sent.push(message)
    return result()
  }
  return {
    sent,
    restore: () => {
      mail.send = previous
    },
  }
}

/**
 * Collect what `reportError` (app/Support/reportError.ts) reports until
 * `restore` is called. It logs `[context] message` through `log.error`.
 * ERROR_WEBHOOK_URL is unset meanwhile, so a test never posts to a real
 * channel.
 */
export function captureReports(): { messages: string[], restore: () => void } {
  const realError = (log as any).error
  const hook = process.env.ERROR_WEBHOOK_URL
  delete process.env.ERROR_WEBHOOK_URL
  const messages: string[] = []
  ;(log as any).error = (message: unknown) => {
    messages.push(String(message))
  }
  return {
    messages,
    restore: () => {
      ;(log as any).error = realError
      if (hook !== undefined)
        process.env.ERROR_WEBHOOK_URL = hook
    },
  }
}
