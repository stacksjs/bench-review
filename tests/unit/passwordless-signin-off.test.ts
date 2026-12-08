import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '@stacksjs/config'
import { resolveActionHandler, runWithRequest } from '@stacksjs/router'
import { describe, expect, test } from 'bun:test'

/**
 * Bench signs people in with an email and a password, and with nothing else.
 *
 * The framework's defaults come from the installed package, and its auth
 * routes include three passwordless ways in: magic links, passkeys, and an
 * older passkey login. Each of them ends by issuing a session token. None has
 * been reviewed for a site that publishes anonymous criticism of named,
 * sitting judges, so all three are off, and these tests hold that down from
 * both sides: what this app sets, and what the framework does with it.
 *
 * A framework update is when this is most likely to move, so a failure here
 * after a bump means "look at the framework's auth routes again", not "update
 * the expectation".
 */

const projectRoot = join(import.meta.dir, '..', '..')
const frameworkAuthRoutes = join(projectRoot, 'node_modules/@stacksjs/defaults/routes/auth.ts')
const frameworkActions = '@stacksjs/defaults/app/Actions/Auth'

/** An address no account has, so nothing here can sign anyone in or send mail. */
const NOBODY = 'passwordless-probe@example.test'

function fakeRequest(method: string, path: string, fields: Record<string, unknown>): any {
  return {
    url: `http://localhost:4008${path}`,
    method,
    params: {},
    query: fields,
    headers: new Headers({ 'origin': 'http://localhost:4000', 'content-type': 'application/json' }),
    get: (key: string) => fields[key],
    all: () => fields,
  }
}

async function answerOf(handle: (request: any) => unknown, request: any): Promise<{ status: number, message: string }> {
  try {
    const answer: any = await runWithRequest(request, () => handle(request))
    const status = typeof answer?.status === 'number' ? answer.status : 200
    const text = typeof answer?.text === 'function' ? await answer.text() : JSON.stringify(answer ?? '')
    let message = text
    try {
      const body = JSON.parse(text)
      message = String(body?.message ?? body?.error ?? text)
    }
    catch {
      // Not JSON: an empty body, which is what the passkey actions send.
    }
    return { status, message }
  }
  catch (error: any) {
    // The router turns a thrown HttpError into a response; read it the same way.
    return { status: Number(error?.status ?? 500), message: String(error?.message ?? error) }
  }
}

async function statusOf(handle: (request: any) => unknown, request: any): Promise<number> {
  return (await answerOf(handle, request)).status
}

async function frameworkAction(name: string): Promise<(request: any) => unknown> {
  const action = (await import(`${frameworkActions}/${name}.ts`)).default
  return (request: any) => action.handle(request)
}

describe('passwordless sign-in is off', () => {
  test('config/auth.ts says so for magic links and for passkeys', () => {
    // `false`, not merely unset: the framework treats both the same today, and
    // writing it out is what keeps a changed default from turning one on.
    expect(config.auth.magicLink?.enabled).toBe(false)
    expect(config.auth.passkeys?.enabled).toBe(false)
  })

  test('the framework answers 404 for a magic link while its switch is off', async () => {
    const send = await frameworkAction('MagicLinkSendAction')
    const consume = await frameworkAction('MagicLinkConsumeAction')

    expect(await statusOf(send, fakeRequest('POST', '/auth/magic-link', { email: NOBODY }))).toBe(404)
    expect(await statusOf(consume, fakeRequest('POST', '/auth/magic-link/consume', { token: 'x'.repeat(32) }))).toBe(404)
  })

  test('the framework answers 404 for a passkey while its switch is off', async () => {
    const options = await frameworkAction('PasskeyAuthenticationOptionsAction')
    const authenticate = await frameworkAction('PasskeyAuthenticationAction')

    expect(await statusOf(options, fakeRequest('POST', '/auth/passkeys/authentication/options', {}))).toBe(404)
    expect(await statusOf(authenticate, fakeRequest('POST', '/auth/passkeys/authentication', {}))).toBe(404)
  })
})

describe('the older passkey login is off', () => {
  /**
   * The framework has no switch for these two, so the app answers them itself.
   * That only works while the framework still sends each path to the action
   * name this app replaces; a rename upstream would hand the path back to the
   * framework's own action without anything here changing.
   */
  test('the framework still sends both paths to the actions this app replaces', () => {
    const routes = readFileSync(frameworkAuthRoutes, 'utf8')

    expect(routes).toMatch(/route\.get\('\/generate-authentication-options', 'Actions\/Auth\/GenerateAuthenticationAction'\)/)
    expect(routes).toMatch(/route\.post\('\/verify-authentication', 'Actions\/Auth\/VerifyAuthenticationAction'\)/)
  })

  test('both paths resolve to this app\'s actions, which answer 404', async () => {
    // Resolved the way the router resolves a route's action, so this is the
    // handler a request would actually reach.
    const generate = await resolveActionHandler('Actions/Auth/GenerateAuthenticationAction')
    const verify = await resolveActionHandler('Actions/Auth/VerifyAuthenticationAction')

    // The message matters as much as the status. The framework's own actions
    // also answer 404 for an address with no account ("User not found"), so a
    // bare 404 would pass with this app's two files deleted.
    const off = { status: 404, message: 'Passkey sign-in is not enabled' }
    expect(await answerOf(generate, fakeRequest('GET', '/generate-authentication-options', { email: NOBODY }))).toEqual(off)
    expect(await answerOf(verify, fakeRequest('POST', '/verify-authentication', { email: NOBODY, res: { id: 'x' } }))).toEqual(off)
  })
})
