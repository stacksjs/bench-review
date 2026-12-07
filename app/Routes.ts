import type { RouteRegistry } from '@stacksjs/router'

/**
 * Route Registry
 *
 * The route files this app loads, keyed by URL prefix. `routes/api.ts` is
 * mounted at `/api`, `routes/v1.ts` at `/v1`.
 *
 * This used to re-export the framework's default registry, which was a
 * vendored copy that happened to list `v1`. The packaged default lists only
 * `api`, so the app's own files are named here, where a framework update
 * cannot drop one.
 *
 * @see https://docs.stacksjs.org/routing
 */
export type { RouteDefinition, RouteRegistry } from '@stacksjs/router'

export default {
  // Auto-prefixed with /api by the route loader.
  'api': 'api',

  'v1': { path: 'v1', prefix: 'v1' },
} satisfies RouteRegistry
