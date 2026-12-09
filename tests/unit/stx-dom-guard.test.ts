import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { scanScriptTags } from '@stacksjs/stx/signal-processing'
import { validateClientScript } from '@stacksjs/stx/script-validation'
import ui from '../../config/ui'

/**
 * Bench's front end reaches the page through stx: refs and signals rather
 * than DOM selectors, useEventListener rather than addEventListener, and the
 * stores rather than events dispatched at document.
 *
 * stx ships a checker for this (validateClientScript, set up by `strict` in
 * config/ui.ts), but stx never runs it in this app: see the note there. These
 * tests run it, with the same allowlist, over every client script in
 * resources/ and over the stores, and fail on any violation.
 */

const projectRoot = join(import.meta.dir, '../..')
const allowPatterns: string[] = ui.strict.allowPatterns

// The scripts stx itself checks when it renders: every <script> except server
// ones, external ones and data blocks (the same test as stx's process.js).
const NOT_CLIENT = /\bserver\b|\bsrc\s*=|\bdata-stx-scoped\b|\bdata-stx-router\b|\btype\s*=\s*["'](?!(?:text\/javascript|application\/javascript|module)["'])[^"']*["']/

// Raw DOM a store still needs, file by file. Anything else in a store fails
// here as it would in a template.
const STORE_ALLOWANCES: Record<string, string[]> = {
  'resources/stores/auth.ts': [
    // The user cookie mirrors who is signed in and ends with the session.
    // stx's useCookie writes its cookie back as soon as it is created, with
    // one fixed lifetime, so it would outlast or cut short the session.
    'document.cookie',
    // The Turnstile widget adds the input that holds its token at runtime, so
    // no ref can name it.
    'querySelector',
    // A full page load to /login when the router is not on the page.
    'location.assign',
  ],
  // Signing out of the admin loads /admin/login over the /login that the auth
  // store's logout has just navigated to.
  'resources/stores/admin.ts': ['location.assign'],
}

interface Script { file: string, source: string, allow: string[] }

async function clientScripts(): Promise<Script[]> {
  const scripts: Script[] = []
  for await (const file of new Bun.Glob('resources/**/*.stx').scan({ cwd: projectRoot })) {
    const source = await Bun.file(join(projectRoot, file)).text()
    for (const script of scanScriptTags(source, { skipAttrs: NOT_CLIENT }))
      scripts.push({ file, source: script.body, allow: allowPatterns })
  }
  return scripts
}

async function stores(): Promise<Script[]> {
  const scripts: Script[] = []
  for await (const file of new Bun.Glob('resources/stores/*.ts').scan({ cwd: projectRoot })) {
    const source = await Bun.file(join(projectRoot, file)).text()
    scripts.push({ file, source, allow: [...allowPatterns, ...(STORE_ALLOWANCES[file] ?? [])] })
  }
  return scripts
}

/** stx's own report for each script that breaks a rule. */
function violations(scripts: Script[], allow?: (script: Script) => string[]): string[] {
  const found: string[] = []
  for (const script of scripts) {
    try {
      validateClientScript(script.source, script.file, {
        enabled: true,
        failOnViolation: true,
        allowPatterns: allow ? allow(script) : script.allow,
      })
    }
    catch (error) {
      found.push((error as Error).message)
    }
  }
  return found
}

describe('stx DOM guard', () => {
  test('no client script in resources/ reaches for the DOM', async () => {
    const scripts = await clientScripts()
    // A glob or scanner that found nothing would pass with nothing checked.
    expect(scripts.length).toBeGreaterThan(60)
    expect(violations(scripts)).toEqual([])
  })

  test('no store reaches for the DOM beyond what it needs', async () => {
    const scripts = await stores()
    expect(scripts.length).toBeGreaterThan(10)
    expect(violations(scripts)).toEqual([])
  })

  // An entry nothing needs any more only waits to let the next one in.
  test('every allowance is still in use', async () => {
    const all = [...await clientScripts(), ...await stores()]
    const unused: string[] = []
    for (const entry of allowPatterns) {
      if (violations(all, script => script.allow.filter(a => a !== entry)).length === 0)
        unused.push(`config/ui.ts: ${entry}`)
    }
    for (const [file, entries] of Object.entries(STORE_ALLOWANCES)) {
      const store = all.filter(script => script.file === file)
      expect(store).toHaveLength(1)
      for (const entry of entries) {
        if (violations(store, script => script.allow.filter(a => a !== entry)).length === 0)
          unused.push(`${file}: ${entry}`)
      }
    }
    expect(unused).toEqual([])
  })

  // The control: with bench's allowlist, each of these must still fail, or
  // the tests above could not catch it.
  test.each([
    'document.querySelector(\'#review\')',
    'document.querySelectorAll(\'.star\')',
    'document.getElementById(\'title\')',
    'document.createElement(\'div\')',
    'document.addEventListener(\'keydown\', onKey)',
    'window.addEventListener(\'scroll\', onScroll)',
    'const focused = document.activeElement',
    'const cookies = document.cookie',
    'localStorage.getItem(\'draft\')',
    'setInterval(poll, 1000)',
  ])('the allowlist does not let %s through', (snippet) => {
    expect(violations([{ file: 'control.stx', source: snippet, allow: allowPatterns }])).toHaveLength(1)
  })
})
