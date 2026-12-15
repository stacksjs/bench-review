/**
 * stx configuration.
 *
 * Most defaults are fine — the explicit pieces here:
 * - `plugins`: registers the `@stacksjs/components` adapter (see
 *   `plugins/stx-components.ts`) so `<Notification>` and friends resolve
 *   from the installed package. No vendored copies under
 *   `resources/components/`.
 * - `root` + directory names match Stacks' conventions for an `app/` +
 *   `resources/` layout, declared explicitly so a fresh checkout doesn't
 *   depend on stx's auto-detection of which root to use. The directory
 *   names below are all relative to `root`.
 *
 *   `root` is load-bearing, not decoration. Left unset, stx infers it
 *   ("No root in config - inferred \"resources\" from the project layout")
 *   and the two pipelines then disagree: the dev server resolves pages
 *   under `resources/` and generates all 57 routes, while the SSG build
 *   resolves `pagesDir` against the project root, finds no `views/` there,
 *   and writes an empty route table to
 *   `storage/framework/stx/route-types.d.ts` - which silently degrades
 *   every typed route path to bare `string`. Pinning `root` makes both
 *   pipelines agree.
 * - `app.head.script`: registers ts-analytics, keyed by App ID (Fathom-style).
 */
import { tsAnalytics } from '@stacksjs/ts-analytics/stx'
import { COLOR_SCHEME_HEAD_TAGS } from './app/Helpers/colorScheme'
import { FONT_HEAD_TAGS } from './app/Helpers/fontHead'
import { TS_ANALYTICS_APP_ID } from './config/ts-analytics'
import site from './site.config'

export default {
  root: 'resources',
  componentsDir: 'components',
  layoutsDir: 'layouts',
  partialsDir: 'components',
  pagesDir: 'views',

  plugins: [
    './plugins/stx-components',
  ],

  app: {
    head: {
      // Fallback title/description for pages that don't set their own via
      // @section('title') / @head (hoisted into the static <head>, stx#1756).
      // Both come from site.config.ts so the shell, the JSON-LD graph, and
      // the sitemap can't disagree about what this site is called.
      title: site.seo.title,
      meta: [
        { name: 'description', content: site.seo.description },
      ],
      // ts-analytics, added like a Nuxt module — only injected when an explicit
      // TS_ANALYTICS_ENDPOINT is configured so local builds never fire dead
      // requests at an unstarted localhost:2027 collector.
      script: process.env.TS_ANALYTICS_ENDPOINT?.trim()
        ? [...tsAnalytics({ appId: TS_ANALYTICS_APP_ID })]
        : [],
      // Self-hosted Geist webfont (preload + @font-face + body override).
      // Static pages get the same tags spliced in by build.ts — the SSG
      // ignores app.head, this covers the dev server shell.
      headRaw: COLOR_SCHEME_HEAD_TAGS + FONT_HEAD_TAGS,
      bodyClass: 'min-h-screen bg-off-white font-sans antialiased',
    },
    router: {
      container: 'main',
    },
  },
}
