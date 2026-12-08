import { defineMiddleware } from '@stacksjs/stx'

/**
 * `auth` route guard, as the static build runs it.
 *
 * Pages that need a signed-in visitor declare
 * `definePageMeta({ middleware: ['auth'] })`, and two things read that:
 *
 *   - The dev server, through the framework's own `auth` gate. It checks the
 *     session cookie on every request and sends a signed-out visitor to
 *     /login?next=<page>.
 *   - The static build (`bun build.ts`), through this file. It renders each
 *     page once, with no visitor behind it, so there is no session to check.
 *
 * This used to answer every build with a redirect to /login. Production
 * serves the built files as they are, so those pages were redirects for
 * everyone: signing in went to /profile, which went straight back to /login.
 * Now the page is built in full and checks the session once it is in the
 * browser, with `requireSignIn` from resources/stores/auth.ts. The API
 * refuses a signed-out visitor's requests either way, and the built page
 * holds nothing of anyone's.
 *
 * The file has to stay: stx fails a page whose guard is not registered
 * (stacksjs/stx#1891), and those pages would drop out of the build.
 * middleware/guest.ts describes the shape stx expects.
 */
export default defineMiddleware(async () => {
  // Nothing to check at build time. Returning nothing lets the page render.
})
