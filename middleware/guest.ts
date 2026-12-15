import { defineMiddleware, navigateTo } from '@stacksjs/stx'

/**
 * `guest` route guard — the inverse of `auth`. Keeps signed-in visitors off
 * the auth-only pages (/login, /register) instead of asking them to sign in
 * again.
 *
 * This has to live HERE, next to `auth.ts`, and in this shape:
 *
 *   - stx's static generator loads route guards from `routeMiddleware.dir`,
 *     which defaults to `<cwd>/middleware` (ssg: `routeMiddleware?.dir ||
 *     'middleware'`). It calls them as `handler(ctx)`, one argument, and
 *     reads the RESULT as a descriptor: `{ type: 'redirect' }` from
 *     `navigateTo(...)`, `{ type: 'abort' }`, or falsy to let the page render.
 *   - A bun-plugin-stx serve guard, `(req, ctx)` returning a real `Response`,
 *     does not fit. A `Response`'s `.type` is never `'redirect'`, so the
 *     generator reads one as "guard passed" and a gated page would render
 *     instead of redirecting. Bench kept guards of that shape in
 *     `resources/middleware/` until 2026-12-08, when they were deleted:
 *     nothing loaded them.
 *
 * Only the static build runs this file. On the dev server the framework's own
 * `guest` gate answers instead, and production serves the built files with no
 * page guards at all.
 *
 * Without a `guest` here the name was simply unregistered, and stx fails an
 * unregistered guard CLOSED (stacksjs/stx#1891), so /login and /register
 * aborted mid-build and were never emitted, while the sitemap went on
 * advertising both. That is what "every sitemap URL has a built file" caught.
 *
 * Pages opt in with `definePageMeta({ middleware: ['guest'] })`.
 */
export default defineMiddleware(async (ctx) => {
  // No request stands behind a guard during static generation, so there is no
  // session to read and `cookies` need not be a populated jar. Optional
  // access throughout: absent means "not signed in", which is the right
  // answer for a page being pre-rendered. The guest version is exactly what
  // /login and /register should ship as.
  const session = ctx?.cookies?.get?.('auth-token')
  if (session) {
    // Signed-in users land on their profile, the canonical "you are signed
    // in" page, rather than the public root.
    return navigateTo('/profile')
  }
})
