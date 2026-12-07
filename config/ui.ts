import type { UiConfig } from '@stacksjs/types'

/**
 * **UI Engine Options**
 *
 * This configuration defines all of your UI Engine options. Because Stacks is fully-typed, you
 * may hover any of the options below and the definitions will be provided. In case you
 * have any questions, feel free to reach out via Discord or GitHub Discussions.
 */
export default {
  shortcuts: [
    [
      'btn',
      'inline-flex items-center px-4 py-2 ml-2 border border-transparent shadow-sm text-base font-medium rounded-md text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 cursor-pointer',
    ],
  ],

  // Responsive layout utilities are safelisted so page STRUCTURE survives SPA
  // navigation. crosswind emits per-page CSS; on a fragment swap the router
  // merges the incoming page's crosswind, but page-specific responsive variants
  // (lg:/md:/sm: grid-cols / col-span / block) weren't reliably emitted into the
  // fragment — so grids collapsed to a single column after nav and e.g. the
  // reviews "Explore Categories" sidebar (hidden lg:block) vanished. Safelisting
  // forces them into every page's output, so the merge always has them.
  safelist: 'prose prose-sm m-auto text-left '
    + 'grid-cols-1 col-span-1 hidden block '
    + 'lg:block lg:hidden lg:flex lg:grid lg:col-span-2 lg:col-span-4 '
    + 'lg:grid-cols-2 lg:grid-cols-3 lg:grid-cols-4 lg:grid-cols-5 lg:grid-cols-6 '
    + 'md:flex md:grid-cols-2 md:grid-cols-5 '
    + 'sm:block sm:hidden sm:flex sm:col-span-2 sm:col-span-3 sm:col-span-4 sm:col-span-6 '
    + 'sm:grid-cols-2 sm:grid-cols-3 sm:grid-cols-6 sm:grid-cols-12',
  trigger: ':stx:',
  classPrefix: 'stx-',
  reset: 'tailwind',

  icons: ['hugeicons'],

  // Whether the dev server may serve the framework's own views as pages.
  //
  // Left unset, it serves every default view whose route bundle is mounted.
  // The framework defaults now come from the installed package, which ships
  // 26 views where the old vendored copy held three, so unset puts framework
  // pages such as /dashboard, /errors/tester and /password/reset/:token on
  // the dev site. The static build never had any of them, so dev serves the
  // app's own views and nothing else.
  //
  // A list of names is also accepted, but a directory in that list is mounted
  // as a page root: `emails` served the welcome email at /welcome.
  defaultViews: false,

  fonts: {
    email: {
      title: 'Mona',
      text: 'Hubot',
    },

    desktop: {
      title: 'Mona',
      text: 'Hubot',
    },

    mobile: {
      title: 'Mona',
      text: 'Hubot',
    },

    web: {
      title: 'Mona',
      text: 'Hubot',
    },
  },

  // ⚠️ INERT IN THE STATIC BUILD. Nothing under this key reaches the emitted
  // CSS. Measured 2026-10-08 on a throwaway probe page that used each class:
  // `theme.colors` entries emit no utility (camelCase or kebab key alike),
  // and neither does the `safelist` below — `lg:grid-cols-5`, `sm:col-span-6`
  // and `prose-sm` are all absent from the built stylesheet, while ordinary
  // utilities picked up from markup (`text-gray-900`) are present.
  //
  // stx DOES have the merge path for this — `mergeCrosswindConfig`
  // (@stacksjs/stx/dist/crosswind-config.js:10) deep-merges `user.theme` over
  // the base and concatenates safelists — so the keys are shaped right; what
  // is missing is the SSG handing config/ui.ts to it. Same family of problem
  // as `app.bodyClass`, which the SSG also drops.
  //
  // The consequence that bit: `bg-off-white` is written in nine places and
  // emitted nothing, so the app's surface colour silently fell through to the
  // user agent's canvas — which is black in dark mode. The surface colours
  // are therefore defined in app/Helpers/colorScheme.ts, which is spliced
  // into every page post-build and demonstrably works. Move them back here if
  // this key ever starts taking effect.
  //
  // `veryCool` was scaffolding and is gone; it never emitted anything either,
  // despite the comment that used to claim `utility class text-very-cool`.
  theme: {
    colors: {
      brand: {
        primary: 'hsl(var(--hue, 217) 78% 51%)',
      },
    },
  },

  // stx's client-script DOM guard (validateClientScript, run on every non-server
  // <script> body at render). WARN-ONLY: failOnViolation stays false so it never
  // throws in dev or prod — it only surfaces raw-DOM usage on the dev-server
  // terminal. Flip to true once the app is e2e-verified clean of anything not
  // allowlisted below.
  //
  // allowPatterns is a rule-global substring match against each rule's message,
  // so each entry grandfathers one prohibited pattern project-wide. The entries
  // below are bench's DELIBERATE, documented deviations; the guard still catches
  // every other prohibited pattern (document.cookie, innerHTML=, bare
  // localStorage / location.assign, window.open, document.write, setInterval, …)
  // — the categories bench does not use.
  strict: {
    enabled: true,
    failOnViolation: false,
    allowPatterns: [
      // window-prefixed globals are deliberate: bare `location` / `history` get
      // shadowed by store signals in stx scopes (documented footgun), so bench
      // always qualifies them with `window.`.
      'window.location',
      'window.history',
      'window.scrollTo',
      'window.addEventListener',
      'window.prompt',
      // Hydration / ref node reads — bench reads its mount nodes by id.
      'getElementById',
      // Fire-once UI timers, all tracked and cancellable (audited: no leaks).
      // setInterval is intentionally NOT allowlisted — poll loops must warn.
      'setTimeout',
      'clearTimeout',
      // RichTextEditor wraps ts-medium-editor; DOM building is inherent to the
      // third-party editor and cannot be expressed as directives.
      'createElement',
      'querySelector',
      'document.addEventListener',
    ],
  },

  // Registers @stacksjs/components as a component source, so <Tabs>, <Dialog>
  // and friends resolve by name from the installed package.
  //
  // This lives HERE, not in the root stx.config.ts, because this is the file
  // stx actually reads. Its loader resolves `{ name: 'stx', alias: 'ui' }` and
  // picks exactly one file — `config/ui.ts` wins, and `stx.config.ts` is never
  // opened. Verified by calling `loadStxConfig()` from the project root: the
  // returned object carries this file's `shortcuts`/`safelist` and none of
  // stx.config.ts's keys.
  //
  // A `config/stx.ts` would take precedence over this file — but it REPLACES
  // rather than merges, so adding one without copying everything below it
  // silently drops the entire Crosswind config. Confirmed by probe.
  plugins: [
    './plugins/stx-components',
  ],

  // Where views/layouts/components live, relative to resources/. Declared here
  // rather than in the root stx.config.ts for the same reason as `plugins`
  // above — config/ui.ts is the only file stx's loader opens, so the identical
  // block in stx.config.ts has never had any effect.
  //
  // `partialsDir` is load-bearing: bench keeps partials in components/, and
  // `@include('Bench/…')` resolves against this. Remove it and every include
  // fails. Note it is resolved from the PROJECT ROOT, unlike componentsDir /
  // layoutsDir / pagesDir just below, which are relative to resources/.
  //
  // It only started working in stx 0.2.176 (stacksjs/stx#1921). Before that the
  // SSG never read the key at all, so `resources/partials` had to be a symlink
  // to `components` — that symlink is now deleted, and this replaces it.
  //
  // The same release also made a failed include FAIL the build instead of
  // splicing an ANSI-escaped error banner into the page. That is why this went
  // unnoticed for three weeks: `bun build.ts` reported "37 pages, 0 failed"
  // while emitting 6KB shells with no header, no footer and no hero. It now
  // throws with the offending include named.
  componentsDir: 'components',
  partialsDir: 'resources/components',
  layoutsDir: 'layouts',
  pagesDir: 'views',

  // Where the route guards live. stx defaults to `<cwd>/middleware`
  // (ssg.ts: `routeMiddleware?.dir || 'middleware'`), and bench keeps them under
  // `resources/`, so `resources/middleware/guest.ts` was never loaded.
  //
  // That used to be invisible: an unregistered guard failed OPEN, so
  // `definePageMeta({ middleware: ['guest'] })` on /login and /register did
  // nothing at all and nobody noticed. stacksjs/stx#1891 made it fail closed,
  // and the build now says so out loud:
  //
  //   Route middleware 'guest' is not registered — failing the guard closed.
  //     ↳ /login — middleware aborted
  routeMiddleware: {
    dir: 'resources/middleware',
  },
} satisfies UiConfig
