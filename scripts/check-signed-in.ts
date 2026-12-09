import { Database } from 'bun:sqlite'
import { join, resolve } from 'node:path'

/**
 * Signs a seeded test account in on a running bench server and puts every
 * page gate to it, the way a browser meets them.
 *
 * A page declaring `definePageMeta({ middleware: ['auth'] })` is gated: the
 * dev server sends a visitor without a session to /login. One declaring
 * 'guest' (sign-in, sign-up) sends a signed-in visitor on. This finds those
 * pages in resources/views and asks the server for each:
 *
 *   signed out   a gated page sends you to /login?next=<that page>, and a
 *                guest page opens
 *   signed in    a gated page opens, as a page and as the router's prefetch,
 *                a guest page sends you on, and /api/auth/session names the
 *                account before and after
 *   signed out   once more after signing out: the session API names no one
 *                and a gated page sends you to /login again
 *
 * A gated page that sends a signed-in visitor to /login is what this is for.
 * The header asks /api/auth/session, so it shows them signed in while the
 * page asks them to sign in.
 *
 *   bun run check:signed-in                 the dev server, http://localhost:4000
 *   bun run check:signed-in <url>           another local server
 *   bun run check:signed-in --locked-db     also: does a signed-in visitor still
 *                                           get in while the database refuses writes?
 *
 * --locked-db holds the write lock on the local SQLite database while it opens
 * one gated page, as a long write or a stuck connection would. The page gate
 * records when the token was last used on every check, and a gate that reads
 * that failed write as "no session" sends the visitor to /login. Every write
 * the dev server makes in those seconds waits, then fails.
 *
 * Signs in as bob@example.com (CHECK_EMAIL for another seeded account) with
 * the password the seeder gives every test account, and always signs out at
 * the end. It prints neither the password nor any token.
 *
 * tests/unit/page-gates.test.ts checks the half this cannot see: that each
 * gated page, and the file the static host serves for it, also checks the
 * session in the browser.
 */

export interface GatedPage {
  /** The view, relative to the project root. */
  file: string
  /** A URL it answers, with 1 for each route parameter. */
  url: string
}

function withoutTemplateComments(source: string): string {
  return source.replace(/\{\{--[\s\S]*?--\}\}/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
}

function withoutJsComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/.*$/gm, '$1')
}

function scriptsOf(source: string): { server: boolean, body: string }[] {
  return [...withoutTemplateComments(source).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attributes]) => !/\bsrc\s*=/.test(attributes))
    .map(([, attributes, body]) => ({ server: /\bserver\b/.test(attributes), body: withoutJsComments(body) }))
}

/** The middleware a view's server script declares through definePageMeta. */
export function serverGates(source: string): string[] {
  const names: string[] = []
  for (const script of scriptsOf(source).filter(s => s.server)) {
    for (const meta of script.body.matchAll(/definePageMeta\(\s*\{[^}]*?\bmiddleware\s*:\s*\[([^\]]*)\]/g)) {
      for (const name of meta[1].matchAll(/['"]([\w-]+)['"]/g))
        names.push(name[1])
    }
  }
  return names
}

/** Whether a view's client script calls requireSignIn (resources/stores/auth.ts). */
export function checksSignInInBrowser(source: string): boolean {
  return scriptsOf(source).some(s => !s.server && /\brequireSignIn\s*\(/.test(s.body))
}

/** A URL a view answers, with 1 for each route parameter. */
export function urlOf(file: string): string {
  const route = file
    .replace(/^resources\/views\//, '')
    .replace(/\.stx$/, '')
    .replace(/(^|\/)index$/, '')
    .replace(/\[[^\]]+\]/g, '1')
  return `/${route}`
}

/** The views that declare the 'auth' and the 'guest' gates. */
export async function pageGates(root: string): Promise<{ auth: GatedPage[], guest: GatedPage[] }> {
  const auth: GatedPage[] = []
  const guest: GatedPage[] = []
  for await (const file of new Bun.Glob('resources/views/**/*.stx').scan({ cwd: root })) {
    const gates = serverGates(await Bun.file(join(root, file)).text())
    if (gates.includes('auth'))
      auth.push({ file, url: urlOf(file) })
    if (gates.includes('guest'))
      guest.push({ file, url: urlOf(file) })
  }
  const byUrl = (a: GatedPage, b: GatedPage): number => a.url.localeCompare(b.url)
  return { auth: auth.sort(byUrl), guest: guest.sort(byUrl) }
}

/**
 * preview.ts's SHELL_REWRITES: the URLs the static host answers from a shared
 * shell rather than a page of their own (DEPLOY.md calls it the source of
 * truth). Read the way gate.ts reads it, by evaluating the array literal:
 * the patterns hold slashes inside character classes, which no regex for
 * regex literals reads reliably.
 */
export async function shellRewrites(root: string): Promise<Array<[RegExp, string]>> {
  const preview = await Bun.file(join(root, 'preview.ts')).text()
  const declaration = preview.indexOf('const SHELL_REWRITES')
  if (declaration < 0)
    throw new Error('preview.ts no longer declares SHELL_REWRITES')
  const open = preview.indexOf('[', preview.indexOf('=', declaration))
  const close = preview.indexOf('\n]', open)
  return new Function(`return ${preview.slice(open, close + 2)}`)() as Array<[RegExp, string]>
}

/** The view the static host serves at a page's URL: a shell, or the page itself. */
export async function servedView(root: string, page: GatedPage, rewrites: Array<[RegExp, string]>): Promise<string | null> {
  const rewrite = rewrites.find(([pattern]) => pattern.test(page.url))
  if (!rewrite)
    return page.file
  const shell = page.url.replace(rewrite[0], rewrite[1]).replace(/^\//, '').replace(/\.html$/, '')
  for (const candidate of [`resources/views/${shell}.stx`, `resources/views/${shell}/index.stx`]) {
    if (await Bun.file(join(root, candidate)).exists())
      return candidate
  }
  return null
}

/**
 * The password database/seeders/UserSeeder.ts gives every test account, read
 * from the seeder's source as gate.ts reads preview.ts: the seeder keeps the
 * constant to itself, and importing the seeder would load the framework into
 * this check.
 */
async function seededPassword(root: string): Promise<string> {
  const source = await Bun.file(join(root, 'database/seeders/UserSeeder.ts')).text()
  const declared = source.match(/\bconst TEST_PASSWORD\s*=\s*(['"`])(.+?)\1/)
  if (!declared)
    throw new Error('database/seeders/UserSeeder.ts no longer declares const TEST_PASSWORD as a string.')
  return declared[2]
}

class CookieJar {
  private cookies = new Map<string, string>()

  take(response: Response): void {
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split(';')
      const at = pair.indexOf('=')
      const name = pair.slice(0, at).trim()
      const value = pair.slice(at + 1).trim()
      const expired = attributes.some((attribute) => {
        const [key, setting = ''] = attribute.split('=').map(part => part.trim())
        if (/^max-age$/i.test(key))
          return Number(setting) <= 0
        if (/^expires$/i.test(key))
          return new Date(setting).getTime() <= Date.now()
        return false
      })
      if (expired || !value)
        this.cookies.delete(name)
      else
        this.cookies.set(name, value)
    }
  }

  get size(): number {
    return this.cookies.size
  }

  header(): Record<string, string> {
    return this.cookies.size ? { cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ') } : {}
  }
}

type Kind = 'page' | 'prefetch'

// What a browser sends to open a page, and what the stx router sends when it
// fetches one ahead of a click (the page without the layout it already has).
const KIND_HEADERS: Record<Kind, Record<string, string>> = {
  page: { 'accept': 'text/html,application/xhtml+xml', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
  prefetch: { 'accept': 'text/html', 'purpose': 'prefetch', 'x-stx-router': 'true', 'x-stx-have-layout': 'layouts/default', 'x-stx-have-layout-group': 'default' },
}

interface Answer {
  status: number
  /** Where a redirect goes, resolved against the server. */
  location: URL | null
  ms: number
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

async function main(): Promise<number> {
  const args = process.argv.slice(2)
  const lockedDb = args.includes('--locked-db')
  const base = (args.find(arg => !arg.startsWith('--')) ?? 'http://localhost:4000').replace(/\/+$/, '')
  const email = (process.env.CHECK_EMAIL ?? 'bob@example.com').trim().toLowerCase()
  const root = process.cwd()

  if (!LOCAL_HOSTS.has(new URL(base).hostname)) {
    console.error(`${base} is not a local server. This signs in a seeded test account, which exists only locally.`)
    return 2
  }

  let password: string
  try {
    password = await seededPassword(root)
  }
  catch (error) {
    console.error((error as Error).message)
    return 2
  }

  const { auth, guest } = await pageGates(root)
  if (!auth.length) {
    console.error('Found no view declaring definePageMeta({ middleware: [\'auth\'] }) in resources/views.')
    return 2
  }

  let failures = 0
  let checks = 0
  const heading = (text: string): void => console.log(`\n${text}`)
  const record = (ok: boolean, what: string, detail: string): void => {
    checks++
    if (!ok)
      failures++
    console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${what.padEnd(36)} ${detail}`)
  }

  const jar = new CookieJar()
  const ask = async (path: string, kind: Kind | 'api', init: RequestInit = {}): Promise<Answer & { body: any }> => {
    const started = performance.now()
    const response = await fetch(`${base}${path}`, {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
      headers: {
        ...(kind === 'api' ? { accept: 'application/json' } : KIND_HEADERS[kind]),
        ...jar.header(),
        ...(init.headers as Record<string, string> | undefined),
      },
    })
    jar.take(response)
    const text = await response.text()
    let body: any = null
    if (kind === 'api') {
      try {
        body = JSON.parse(text)
      }
      catch {
        body = null
      }
    }
    const location = response.headers.get('location')
    return { status: response.status, location: location ? new URL(location, base) : null, ms: performance.now() - started, body }
  }

  const sessionEmail = async (): Promise<string | null | undefined> => {
    const answer = await ask('/api/auth/session', 'api')
    if (answer.status !== 200 || !answer.body || !('user' in answer.body))
      return undefined
    return answer.body.user?.email?.toLowerCase() ?? null
  }

  const sentToSignIn = (answer: Answer): boolean => answer.status >= 300 && answer.status < 400 && answer.location?.pathname === '/login'
  const describe = (answer: Answer): string => answer.location ? `${answer.status} to ${answer.location.pathname}${answer.location.search}` : String(answer.status)

  // Signed out, before anything else: proves the server is up and that the
  // gates turn a visitor without a session away.
  try {
    if (await sessionEmail() !== null) {
      console.error(`${base}/api/auth/session did not answer { user: null } to a visitor without cookies. Is this a bench server?`)
      return 2
    }
  }
  catch {
    console.error(`No server answers at ${base}. Start the dev server: ./buddy dev`)
    return 2
  }

  console.log(`Page gates at ${base}, as ${email}: ${auth.length} gated pages, ${guest.length} guest pages.`)
  heading('Signed out')
  for (const page of auth) {
    for (const kind of ['page', 'prefetch'] as const) {
      const answer = await ask(page.url, kind)
      const ok = sentToSignIn(answer) && answer.location?.searchParams.get('next') === page.url
      record(ok, `${page.url} (${kind})`, ok ? 'sends you to sign in, then back here' : `expected a redirect to /login?next=${encodeURIComponent(page.url)}, got ${describe(answer)}`)
    }
  }
  for (const page of guest) {
    const answer = await ask(page.url, 'page')
    record(answer.status === 200, `${page.url} (page)`, answer.status === 200 ? 'opens' : `expected 200, got ${describe(answer)}`)
  }

  // --locked-db: the dev server's database, opened before signing in so the
  // check can see that its own sign-in landed there. A lock on any other
  // file would leave the server untouched and prove nothing.
  let database: Database | null = null
  let lastTokenBefore = 0
  if (lockedDb && (process.env.DB_CONNECTION ?? 'sqlite') === 'sqlite') {
    const file = resolve(root, process.env.DB_DATABASE || 'database/stacks.sqlite')
    if (await Bun.file(file).exists()) {
      database = new Database(file)
      database.run('PRAGMA busy_timeout = 5000')
      lastTokenBefore = (database.query('SELECT coalesce(max(id), 0) AS id FROM oauth_access_tokens').get() as { id: number }).id
    }
  }

  try {
    const signIn = await ask('/api/auth/login', 'api', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'origin': base },
      body: JSON.stringify({ email, password, remember: false }),
    })
    if (signIn.status !== 200 || signIn.body?.requires_two_factor || !jar.size) {
      const why = signIn.body?.requires_two_factor
        ? 'the account has two-factor sign-in; set CHECK_EMAIL to one without it'
        : signIn.status === 401
          ? 'the seeded password was refused: seed the database (./buddy seed) or set CHECK_EMAIL'
          : signIn.status === 429
            ? 'the server allows 10 sign-ins a minute from one address; try again in a minute'
            : `the server answered ${signIn.status}${signIn.body?.message ? `: ${signIn.body.message}` : ''}`
      console.error(`\nCould not sign in as ${email}: ${why}`)
      return 2
    }

    try {
      heading(`Signed in as ${email}`)
      const named = await sessionEmail()
      record(named === email, '/api/auth/session', named === email ? `names ${email}` : `expected ${email}, got ${named === null ? 'no one' : named === undefined ? 'no answer' : named}`)
      for (const page of auth) {
        for (const kind of ['page', 'prefetch'] as const) {
          const answer = await ask(page.url, kind)
          const detail = answer.status === 200
            ? 'opens'
            : sentToSignIn(answer)
              ? `sent to sign in (${describe(answer)}) while the session API names ${email}`
              : `expected 200, got ${describe(answer)}`
          record(answer.status === 200, `${page.url} (${kind})`, detail)
        }
      }
      for (const page of guest) {
        const answer = await ask(page.url, 'page')
        const onwards = answer.status >= 300 && answer.status < 400 && answer.location !== null && !guest.some(g => g.url === answer.location?.pathname)
        record(onwards, `${page.url} (page)`, onwards ? `sends you on (${describe(answer)})` : `expected a redirect away from it, got ${describe(answer)}`)
      }
      const stillNamed = await sessionEmail()
      record(stillNamed === email, '/api/auth/session, afterwards', stillNamed === email ? `still names ${email}` : `expected ${email}, got ${stillNamed ?? 'no one'}`)

      if (lockedDb) {
        heading('Signed in, while the database refuses writes')
        const page = auth.find(p => p.url === '/profile') ?? auth[0]
        const landed = database?.query('SELECT count(*) AS n FROM oauth_access_tokens WHERE id > ? AND tokenable_id IN (SELECT id FROM users WHERE lower(email) = ?)').get(lastTokenBefore, email) as { n: number } | undefined
        if (!database) {
          record(false, '--locked-db', 'needs the local SQLite database the dev server uses (DB_CONNECTION, DB_DATABASE)')
        }
        else if (!landed?.n) {
          record(false, '--locked-db', 'this sign-in is not in the database DB_DATABASE names, so the server uses another one')
        }
        else {
          database.run('BEGIN IMMEDIATE')
          let answer: Answer
          try {
            answer = await ask(page.url, 'page')
          }
          finally {
            database.run('ROLLBACK')
          }
          const took = `${(answer.ms / 1000).toFixed(1)} s`
          const detail = answer.status === 200
            ? `opens (in ${took})`
            : sentToSignIn(answer)
              ? `sent to sign in after ${took} (${describe(answer)}): the page gate read a failed write as no session`
              : `expected 200, got ${describe(answer)} after ${took}`
          record(answer.status === 200, `${page.url} (page)`, detail)
        }
      }
    }
    finally {
      const signOut = await ask('/api/auth/logout', 'api', { method: 'POST', headers: { origin: base } })
      heading('Signed out again')
      record(signOut.status === 200, '/api/auth/logout', signOut.status === 200 ? 'signs out' : `expected 200, got ${describe(signOut)}`)
    }
  }
  finally {
    database?.close()
  }

  const named = await sessionEmail()
  record(named === null, '/api/auth/session', named === null ? 'names no one' : `expected no one, got ${named ?? 'no answer'}`)
  const after = await ask(auth[0].url, 'page')
  record(sentToSignIn(after), `${auth[0].url} (page)`, sentToSignIn(after) ? 'sends you to sign in' : `expected a redirect to /login, got ${describe(after)}`)

  console.log(`\n${checks} checks, ${failures} failed.`)
  return failures ? 1 : 0
}

if (import.meta.main)
  process.exit(await main())
