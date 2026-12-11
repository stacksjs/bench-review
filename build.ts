#!/usr/bin/env bun
import { buildApp } from '@stacksjs/stx'
import { generateMobileAssociations } from './scripts/generate-mobile-associations'
import { resolveApiEndpoint, tsAnalyticsTag } from './app/Helpers/analyticsTag'
import { TS_ANALYTICS_APP_ID } from './config/ts-analytics'
import { cspMetaTag, cspPolicyFor } from './app/Helpers/cspMeta'
import { COLOR_SCHEME_HEAD_TAGS } from './app/Helpers/colorScheme'
import { FONT_HEAD_TAGS } from './app/Helpers/fontHead'
import { injectEntitySeo, loadEntitySeo } from './app/Helpers/entitySeo'
import { injectNoindex, injectSeoHead, NOINDEX_PAGES, SEO_PAGES } from './app/Helpers/seoPages'
import { buildRobotsTxt, buildSitemapXml, normalizeBase } from './app/Helpers/sitemap'

// eslint-disable-next-line ts/no-top-level-await
await buildApp()

// Per-page SEO head injection. useHead/useSeoMeta/@head only take effect
// client-side, so canonical + OG + Twitter + per-page description never
// reach the static <head> that crawlers and social scrapers read. Splice
// them in here, with URLs derived from APP_URL. (Per-judge pages need
// build-time static generation first — #46.)
try {
  const seoBase = normalizeBase(process.env.APP_URL)
  let injected = 0
  for (const [file, seo] of Object.entries(SEO_PAGES)) {
    const path = `dist/${file}`
    const f = Bun.file(path)
    // eslint-disable-next-line ts/no-top-level-await
    if (!(await f.exists()))
      continue
    // eslint-disable-next-line ts/no-top-level-await
    const html = await f.text()
    // eslint-disable-next-line ts/no-top-level-await
    await Bun.write(path, injectSeoHead(html, seo, seoBase))
    injected++
  }
  console.log(`[build] injected SEO head into ${injected} static pages`)

  // Error pages and token-flow landings: crawlable, but nothing you'd want
  // kept. Same splice-into-static-<head> reason as above.
  let noindexed = 0
  for (const file of NOINDEX_PAGES) {
    const path = `dist/${file}`
    const f = Bun.file(path)
    // eslint-disable-next-line ts/no-top-level-await
    if (!(await f.exists()))
      continue
    // eslint-disable-next-line ts/no-top-level-await
    const html = await f.text()
    const out = injectNoindex(html)
    if (out !== html) {
      // eslint-disable-next-line ts/no-top-level-await
      await Bun.write(path, out)
      noindexed++
    }
  }
  console.log(`[build] marked ${noindexed} static pages noindex`)

  // Per-entity heads for the pre-rendered dynamic pages. SEO_PAGES is a
  // hand-written table, which can't scale to one entry per judge; these come
  // from the database at build time instead.
  let entities = 0
  // eslint-disable-next-line ts/no-top-level-await
  const entitySeo = await loadEntitySeo(seoBase)
  for (const [file, seo] of entitySeo) {
    const path = `dist/${file}`
    const f = Bun.file(path)
    // eslint-disable-next-line ts/no-top-level-await
    if (!(await f.exists()))
      continue
    // eslint-disable-next-line ts/no-top-level-await
    const html = await f.text()
    // eslint-disable-next-line ts/no-top-level-await
    await Bun.write(path, injectEntitySeo(html, seo, seoBase))
    entities++
  }
  console.log(`[build] injected per-entity SEO into ${entities} dynamic pages`)

  // Self-canonical for everything else. The 65 pre-rendered dynamic pages
  // (judge profiles, courthouses, review articles) aren't in SEO_PAGES — their
  // descriptions need per-entity data — but each is a distinct URL and needs to
  // say so, or /judges/1/profile, /judges/1/reviews and /judges/1/rulings look
  // like three copies of one page with no declared preference between them.
  let canonicalised = 0
  const skip = new Set([...Object.keys(SEO_PAGES), ...NOINDEX_PAGES])
  for (const file of new Bun.Glob('**/*.html').scanSync('dist')) {
    if (skip.has(file))
      continue
    const path = `dist/${file}`
    // eslint-disable-next-line ts/no-top-level-await
    const html = await Bun.file(path).text()
    if (!html.includes('</head>') || html.includes('rel="canonical"'))
      continue
    const route = `/${file.replace(/index\.html$/, '').replace(/\.html$/, '')}`.replace(/\/$/, '') || '/'
    const tag = `<link rel="canonical" href="${seoBase}${route}">`
    // eslint-disable-next-line ts/no-top-level-await
    await Bun.write(path, html.replace('</head>', `  ${tag}\n</head>`))
    canonicalised++
  }
  console.log(`[build] added self-canonical to ${canonicalised} pages`)
}
catch (err) {
  console.warn('[build] SEO head injection skipped:', err instanceof Error ? err.message : err)
}

// ts-analytics: inject the shared tracker into every built page's <head> ONLY
// when TS_ANALYTICS_ENDPOINT is explicitly configured. Skipping when unset
// avoids firing dead ERR_CONNECTION_REFUSED requests at localhost:2027 in local
// previews and keeps Lighthouse Best Practices at 100.
try {
  const analyticsEndpoint = (process.env.TS_ANALYTICS_ENDPOINT ?? '').trim()
  const tag = analyticsEndpoint
    ? tsAnalyticsTag({ appId: TS_ANALYTICS_APP_ID, apiEndpoint: analyticsEndpoint })
    : ''
  if (tag) {
    const glob = new Bun.Glob('**/*.html')
    let injected = 0
    // eslint-disable-next-line ts/no-top-level-await
    for await (const file of glob.scan('dist')) {
      const path = `dist/${file}`
      // eslint-disable-next-line ts/no-top-level-await
      const html = await Bun.file(path).text()
      if (!html.includes('</head>') || html.includes(tag) || html.includes(`data-site="${TS_ANALYTICS_APP_ID}"`))
        continue
      // eslint-disable-next-line ts/no-top-level-await
      await Bun.write(path, html.replace('</head>', `${tag}</head>`))
      injected++
    }
    console.log(`[build] injected ts-analytics into ${injected} static pages`)
  }
}
catch (err) {
  console.warn('[build] ts-analytics injection skipped:', err instanceof Error ? err.message : err)
}

// Externalize & minify shared inline stx bundles (`data-stx-stores` and
// `data-stx-composables`). buildApp() inlines ~99 KB of unminified stores +
// composables into every single HTML document's <head>; hoisting each unique
// body into a hashed, minified `/_stx/*.js` file cuts HTML payload in half and
// makes the bundle cacheable across all 3,028 pages. Runs BEFORE CSP hashing.
try {
  const externalCache = new Map<string, string>()
  const minifyBundle = async (kind: string, code: string): Promise<string> => {
    const rawHash = new Bun.CryptoHasher('sha256').update(code, 'utf8').digest('hex').slice(0, 8)
    const cacheKey = `${kind}:${rawHash}`
    const existing = externalCache.get(cacheKey)
    if (existing)
      return existing

    const tmpPath = `dist/_stx/.tmp-${kind}-${rawHash}.js`
    await Bun.write(tmpPath, code)
    let outCode = code
    try {
      const built = await Bun.build({ entrypoints: [tmpPath], minify: true, target: 'browser' })
      if (built.success && built.outputs[0])
        outCode = await built.outputs[0].text()
    }
    finally {
      await Bun.file(tmpPath).unlink().catch(() => {})
    }
    const outHash = new Bun.CryptoHasher('sha256').update(outCode, 'utf8').digest('hex').slice(0, 8)
    const publicPath = `/_stx/${kind}.${outHash}.js`
    await Bun.write(`dist${publicPath}`, outCode)
    externalCache.set(cacheKey, publicPath)
    return publicPath
  }

  const glob = new Bun.Glob('**/*.html')
  let externalizedPages = 0
  let bytesSaved = 0
  const STORES_RE = /<script\s+data-stx-stores>([\s\S]*?)<\/script>/
  const COMPOSABLES_RE = /<script\s+data-stx-composables>([\s\S]*?)<\/script>/

  // eslint-disable-next-line ts/no-top-level-await
  for await (const file of glob.scan('dist')) {
    const path = `dist/${file}`
    // eslint-disable-next-line ts/no-top-level-await
    let html = await Bun.file(path).text()
    const before = html.length
    let changed = false

    const storesMatch = html.match(STORES_RE)
    if (storesMatch && storesMatch[1].trim().length > 0) {
      // eslint-disable-next-line ts/no-top-level-await
      const src = await minifyBundle('stores', storesMatch[1])
      html = html.replace(STORES_RE, () => `<script data-stx-stores src="${src}"></script>`)
      changed = true
    }

    const compMatch = html.match(COMPOSABLES_RE)
    if (compMatch && compMatch[1].trim().length > 0) {
      // eslint-disable-next-line ts/no-top-level-await
      const src = await minifyBundle('composables', compMatch[1])
      html = html.replace(COMPOSABLES_RE, () => `<script data-stx-composables src="${src}"></script>`)
      changed = true
    }

    if (changed) {
      // eslint-disable-next-line ts/no-top-level-await
      await Bun.write(path, html)
      externalizedPages++
      bytesSaved += Math.max(0, before - html.length)
    }
  }
  console.log(`[build] externalized stores/composables across ${externalizedPages} pages (${Math.round(bytesSaved / 1024)} KB removed from HTML)`)
}
catch (err) {
  console.warn('[build] stores/composables externalization skipped:', err instanceof Error ? err.message : err)
}

// Webfont (self-hosted Geist): preload + @font-face + body font-family.
// Same post-build splice as SEO/analytics — buildApp()'s SSG ignores
// config.app.head, so the dev-server headRaw never reaches static pages.
// Best-effort + idempotent.
try {
  const glob = new Bun.Glob('**/*.html')
  let injected = 0
  // eslint-disable-next-line ts/no-top-level-await
  for await (const file of glob.scan('dist')) {
    const path = `dist/${file}`
    // eslint-disable-next-line ts/no-top-level-await
    const html = await Bun.file(path).text()
    if (!html.includes('</head>') || html.includes('geist-latin-wght-normal.woff2'))
      continue
    // eslint-disable-next-line ts/no-top-level-await
    await Bun.write(path, html.replace('</head>', `${FONT_HEAD_TAGS}</head>`))
    injected++
  }
  console.log(`[build] injected webfont head into ${injected} static pages`)
}
catch (err) {
  console.warn('[build] webfont head injection skipped:', err instanceof Error ? err.message : err)
}

// Colour scheme: declare the site light-only and pin the page background.
// Same post-build splice, same reason. Without it every page rendered dark
// grey text on the user agent's black canvas for anyone in dark mode, because
// nothing in bench paints a background — see app/Helpers/colorScheme.ts.
// Best-effort + idempotent.
try {
  const glob = new Bun.Glob('**/*.html')
  let injected = 0
  // eslint-disable-next-line ts/no-top-level-await
  for await (const file of glob.scan('dist')) {
    const path = `dist/${file}`
    // eslint-disable-next-line ts/no-top-level-await
    const html = await Bun.file(path).text()
    if (!html.includes('</head>') || html.includes('name="color-scheme"'))
      continue
    // eslint-disable-next-line ts/no-top-level-await
    await Bun.write(path, html.replace('</head>', `${COLOR_SCHEME_HEAD_TAGS}</head>`))
    injected++
  }
  console.log(`[build] declared light colour scheme on ${injected} static pages`)
}
catch (err) {
  console.warn('[build] colour-scheme injection skipped:', err instanceof Error ? err.message : err)
}


// Cloudflare Turnstile on the signup form (bench-review#51). The widget needs
// a site key, which is deployment-specific, so the .stx source ships an empty
// `data-turnstile-slot` div and this step fills it in — the same post-build
// splice the SEO, analytics and colour-scheme steps use, and for the same
// reason (buildApp()'s SSG ignores config.app.head).
//
// MUST run before the CSP step, which hashes and enumerates what is actually
// on the page: the script tag added here is what tells cspPolicyFor to allow
// challenges.cloudflare.com.
//
// No key, no widget — and no key is committed. A build without
// TURNSTILE_SITE_KEY ships the form unprotected, which matches the server:
// verifyTurnstile() passes through when TURNSTILE_SECRET_KEY is unset. The
// conformance gate is what stops that pairing reaching production.
try {
  const siteKey = (process.env.TURNSTILE_SITE_KEY ?? '').trim()
  if (!siteKey) {
    console.log('[build] TURNSTILE_SITE_KEY unset — signup ships without the widget')
  }
  else {
    const glob = new Bun.Glob('**/*.html')
    let injected = 0
    // eslint-disable-next-line ts/no-top-level-await
    for await (const file of glob.scan('dist')) {
      const path = `dist/${file}`
      // eslint-disable-next-line ts/no-top-level-await
      const html = await Bun.file(path).text()
      if (!html.includes('data-turnstile-slot') || html.includes('challenges.cloudflare.com'))
        continue
      // Only the data-sitekey is added. The `cf-turnstile` class Turnstile
      // scans for lives in the template alongside the layout classes: adding
      // a second `class` attribute here would have produced
      // `class="cf-turnstile" ... class="flex justify-center"`, and a browser
      // keeps the FIRST and silently drops the rest.
      const withWidget = html.replace(
        /<div data-turnstile-slot/g,
        `<div data-turnstile-slot data-sitekey="${siteKey}"`,
      )
      // defer, so the widget script never blocks first paint of the form.
      const loader = '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" defer></script>'
      // eslint-disable-next-line ts/no-top-level-await
      await Bun.write(path, withWidget.replace('</head>', `${loader}</head>`))
      injected++
    }
    console.log(`[build] injected Turnstile widget into ${injected} static pages`)
  }
}
catch (err) {
  console.warn('[build] Turnstile injection skipped:', err instanceof Error ? err.message : err)
}


// Content-Security-Policy (bench-review#3 hardening). Splice a CSP <meta>
// into every built page's <head>, same post-build mechanism as the SEO +
// analytics steps. Ships only the provably-non-breaking baseline
// (object-src/base-uri/form-action); the exfil-blocking connect/img/script
// directives are env-dependent and must be verified against a live app
// before enabling — see app/Helpers/cspMeta.ts. Best-effort + idempotent.
try {
  // Per-page policy: the baseline plus a script-src carrying a sha256 for each
  // inline script ON THAT PAGE. Runs last, after every pass that can add a
  // script, because it hashes what is actually there.
  const analyticsOrigin = (process.env.TS_ANALYTICS_ENDPOINT ?? '').trim()
    ? resolveApiEndpoint()
    : ''
  const glob = new Bun.Glob('**/*.html')
  let injected = 0
  // eslint-disable-next-line ts/no-top-level-await
  for await (const file of glob.scan('dist')) {
    const path = `dist/${file}`
    // eslint-disable-next-line ts/no-top-level-await
    const html = await Bun.file(path).text()
    if (!html.includes('</head>') || html.includes('http-equiv="Content-Security-Policy"'))
      continue
    const tag = cspMetaTag(cspPolicyFor(html, analyticsOrigin))
    // eslint-disable-next-line ts/no-top-level-await
    await Bun.write(path, html.replace('</head>', `${tag}</head>`))
    injected++
  }
  console.log(`[build] injected CSP meta into ${injected} static pages`)
}
catch (err) {
  console.warn('[build] CSP meta injection skipped:', err instanceof Error ? err.message : err)
}

// Universal links (bench-review#80). `config/mobile.ts` entitles
// `applinks:benchreview.org`, which is only half of one — iOS also fetches
// `/.well-known/apple-app-site-association` from the domain and will not open
// a link in the app unless that file names this exact team+bundle.
//
// Written into `public/` BEFORE the copy would be too late, so it goes
// straight into `dist/` here. Regenerated every build so it cannot drift from
// the app's identity.
//
// Skipped silently when APPLE_TEAM_ID is unset, because that is the ordinary
// state of a checkout that is not building the app — the conformance gate is
// what reports it when a release build should have had one.
try {
  // eslint-disable-next-line ts/no-top-level-await
  const written = await generateMobileAssociations(process.env, 'dist')
  if (written.length)
    console.log(`[build] wrote ${written[0]}`)
}
catch (err) {
  console.warn('[build] apple-app-site-association generation skipped:', err instanceof Error ? err.message : err)
}

// buildApp() emits a page-derived dist/sitemap.xml hardcoded to localhost
// and listing internal/test pages. Overwrite it (and robots.txt) with the
// DB-derived sitemap whose absolute URLs come from APP_URL, so the static
// artifacts a host serves match the deploy domain. Best-effort: a missing
// or unmigrated DB at build time must not fail the whole build.
try {
  const base = normalizeBase(process.env.APP_URL)
  // eslint-disable-next-line ts/no-top-level-await
  const xml = await buildSitemapXml(base)
  // eslint-disable-next-line ts/no-top-level-await
  await Bun.write('dist/sitemap.xml', xml)
  // eslint-disable-next-line ts/no-top-level-await
  await Bun.write('dist/robots.txt', buildRobotsTxt(base))
  console.log(`[build] wrote dist/sitemap.xml + dist/robots.txt (base: ${base})`)
}
catch (err) {
  console.warn('[build] sitemap/robots generation skipped:', err instanceof Error ? err.message : err)
}
