import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { checksSignInInBrowser, pageGates, servedView, serverGates, shellRewrites, urlOf } from '../../scripts/check-signed-in'

/**
 * A gated page is gated twice. On the dev server the framework's `auth`
 * middleware, declared with definePageMeta, sends a visitor without a session
 * to /login. The static build has no visitor to check, so the page also calls
 * useStore('auth').requireSignIn() in the browser. A page with only the first
 * is open to anyone in production; one with only the second behaves one way
 * on the dev server and another in production.
 *
 * scripts/check-signed-in.ts puts the server half to a running server, signed
 * in and signed out: `bun run check:signed-in`. This checks the browser half,
 * which no request to the dev server can see.
 */

const projectRoot = join(import.meta.dir, '../..')

async function source(file: string): Promise<string> {
  return Bun.file(join(projectRoot, file)).text()
}

describe('page gates', () => {
  // These stay behind sign-in: taking the gate off one of them fails here.
  // /judges/review/:id was open on both sides while its note said it was
  // gated.
  test('the pages behind sign-in are gated, and the sign-in pages are for guests', async () => {
    const { auth, guest } = await pageGates(projectRoot)
    expect(auth.map(page => page.url)).toEqual(expect.arrayContaining([
      '/article/1/edit',
      '/judges/review',
      '/judges/review/1',
      '/my-reviews',
      '/notifications',
      '/profile',
      '/review',
      '/review/1',
      '/settings',
    ]))
    expect(guest.map(page => page.url)).toEqual(expect.arrayContaining(['/login', '/register']))
  })

  test('every gated page also checks the session in the browser', async () => {
    const { auth } = await pageGates(projectRoot)
    const missing: string[] = []
    for (const page of auth) {
      if (!checksSignInInBrowser(await source(page.file)))
        missing.push(`${page.file} declares the auth middleware but does not call requireSignIn()`)
    }
    expect(missing).toEqual([])
  })

  // The static host answers some URLs from a shared shell (preview.ts's
  // SHELL_REWRITES): /review/12 gets review.html, built from
  // review/index.stx. The shell is what runs in the browser, so it is the
  // one that has to check.
  test('what the static host serves for each gated page checks the session in the browser', async () => {
    const { auth } = await pageGates(projectRoot)
    const rewrites = await shellRewrites(projectRoot)
    const missing: string[] = []
    for (const page of auth) {
      const served = await servedView(projectRoot, page, rewrites)
      if (!served)
        missing.push(`${page.url}: preview.ts serves it a shell that no view builds`)
      else if (!checksSignInInBrowser(await source(served)))
        missing.push(`${page.url}: served from ${served}, which does not call requireSignIn()`)
    }
    expect(missing).toEqual([])
  })

  test('the static host serves /review/1 from the review shell', async () => {
    const page = { file: 'resources/views/review/[id].stx', url: '/review/1' }
    expect(await servedView(projectRoot, page, await shellRewrites(projectRoot))).toBe('resources/views/review/index.stx')
  })

  test('every page that checks in the browser is gated on the server too', async () => {
    const { auth } = await pageGates(projectRoot)
    const gated = new Set(auth.map(page => page.file))
    const ungated: string[] = []
    for await (const file of new Bun.Glob('resources/views/**/*.stx').scan({ cwd: projectRoot })) {
      if (!gated.has(file) && checksSignInInBrowser(await source(file)))
        ungated.push(`${file} calls requireSignIn() but does not declare the auth middleware`)
    }
    expect(ungated).toEqual([])
  })
})

describe('reading a view', () => {
  const server = '<script server>\n  definePageMeta({ middleware: [\'auth\'] })\n</script>'
  const client = '<script client>\n  useStore(\'auth\').requireSignIn()\n</script>'

  test('reads both gates', () => {
    expect(serverGates(`${server}\n${client}`)).toEqual(['auth'])
    expect(checksSignInInBrowser(`${server}\n${client}`)).toBe(true)
    expect(serverGates('<script server>\n  definePageMeta({ middleware: [\'guest\'] })\n</script>')).toEqual(['guest'])
  })

  test('a gate in a comment does not count', () => {
    expect(serverGates(server.replace('definePageMeta', '// definePageMeta'))).toEqual([])
    expect(checksSignInInBrowser(client.replace('useStore', '// useStore'))).toBe(false)
    expect(serverGates(`{{-- ${server} --}}`)).toEqual([])
    expect(checksSignInInBrowser(`{{-- ${client} --}}`)).toBe(false)
    expect(serverGates('{{-- An auth-gated form (`middleware: [\'auth\']` below) --}}')).toEqual([])
  })

  test('a gate in the wrong script does not count', () => {
    expect(serverGates(server.replace('<script server>', '<script client>'))).toEqual([])
    expect(checksSignInInBrowser(client.replace('<script client>', '<script server>'))).toBe(false)
  })

  test('the control: the profile page without its browser check fails', async () => {
    const profile = await source('resources/views/profile/index.stx')
    expect(checksSignInInBrowser(profile)).toBe(true)
    expect(checksSignInInBrowser(profile.replace('useStore(\'auth\').requireSignIn()', ''))).toBe(false)
  })

  test('a URL for each view', () => {
    expect(urlOf('resources/views/profile/index.stx')).toBe('/profile')
    expect(urlOf('resources/views/my-reviews.stx')).toBe('/my-reviews')
    expect(urlOf('resources/views/review/[id].stx')).toBe('/review/1')
    expect(urlOf('resources/views/index.stx')).toBe('/')
  })
})
