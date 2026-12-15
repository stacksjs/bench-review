/**
 * pickier configuration.
 *
 * Two things only, both of which were previously carried as per-file noise.
 *
 * 1. `ts/no-top-level-await` is off. This is a Bun project: top-level await is
 *    the idiomatic way to write a script here, and every entry point uses it.
 *    `build.ts` alone had carried 32 `// eslint-disable-next-line` comments for
 *    this one rule, and newer pickier reaches `gate.ts`, the `scripts/` CLIs and
 *    the generated trees too, which would have meant roughly fifteen more. The
 *    rule is answering a question this codebase does not have.
 *
 * 2. `storage/framework/**` is ignored. It is framework output and a vendored
 *    copy of the defaults, not app code, so lint findings there cannot be acted
 *    on: `./buddy publish:defaults` owns those files. pickier's own defaults
 *    already ignore `storage/framework/stx/**`, `storage/framework/runtime/**`
 *    and `storage/cloud/**`; this extends the same reasoning to the rest of the
 *    generated tree. `dist-offline/**` joins it because the defaults only cover
 *    `dist/**`, so the offline bundle's built JS was being linted.
 *
 * `ignores` REPLACES the defaults rather than merging, so the full default list
 * is restated here. Dropping an entry silently puts node_modules back in scope.
 */
export default {
  ignores: [
    // pickier's defaults, restated.
    '**/node_modules/**',
    '**/.pnpm/**',
    '**/.yarn/**',
    '**/dist/**',
    '**/build/**',
    '**/out/**',
    '**/.output/**',
    '**/.next/**',
    '**/.nuxt/**',
    '**/.vite/**',
    '**/.turbo/**',
    '**/.cache/**',
    '**/coverage/**',
    '**/vendor/**',
    '**/pantry/**',
    '**/tmp/**',
    '**/.git/**',
    '**/.idea/**',
    '**/.vscode/**',
    '**/.zed/**',
    '**/.cursor/**',
    '**/.claude/**',
    '**/.github/**',
    '**/*.test.ts',
    '**/*.spec.ts',
    '**/.bunpress/**',
    '**/.vitepress/cache/**',
    '**/storage/framework/stx/**',
    '**/storage/framework/runtime/**',
    '**/storage/cloud/**',
    '**/*.lock',
    '**/package-lock.json',
    '**/pnpm-lock.yaml',

    // Generated and vendored, added here.
    '**/storage/framework/**',
    '**/dist-offline/**',
  ],

  format: {
    maxAttributesPerLine: 3,
  },

  pluginRules: {
    'ts/no-top-level-await': 'off',
    'stx/max-attributes-per-line': 'warn',
    'stx/no-inline-dom-access': ['warn', { browserGlobs: ['resources/stores/**/*.ts'] }],
    // pickier 0.2.7 STX rules: `require-for-key` is not yet adopted across
    // legacy templates, and `no-duplicate-attributes` / `no-unclosed-tags`
    // currently scan inside `{{-- ... --}}` Blade comments.
    'stx/require-for-key': 'warn',
    'stx/no-duplicate-attributes': 'warn',
    'stx/no-unclosed-tags': 'warn',
  },
}
