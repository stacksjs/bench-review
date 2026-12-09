# Claude Code Guidelines

## Linting

- Use **pickier** for linting — never use eslint directly
- Run `bunx --bun pickier .` to lint, `bunx --bun pickier . --fix` to auto-fix
- When fixing unused variable warnings, prefer `// eslint-disable-next-line` comments over prefixing with `_`

## Frontend

- Use **stx** for templating — never write vanilla JS (`var`, `document.*`, `window.*`) in stx templates
- Use **crosswind** as the default CSS framework which enables standard Tailwind-like utility classes
- stx `<script>` tags should only contain stx-compatible code (signals, composables, directives)
- `tests/unit/stx-dom-guard.test.ts` enforces this over every client script and every store with stx's own checker: no DOM selectors, no `document.createElement`, no `addEventListener` on document or window. Reach elements through refs, listen with `useEventListener`, and share state through stores. The few exceptions, each with its reason, are in `config/ui.ts` (`strict.allowPatterns`) and in that test
- At most three attributes on a line in a template tag: a tag with more gets one attribute per line. `bun run lint:attributes --fix` rewrites them, and `tests/unit/stx-attributes.test.ts` fails on any left. It is a script, not a pickier rule, because in pickier 0.1.101 a plugin of the project's own switches off pickier's built-in rules

## Dependencies

- **buddy-bot** handles dependency updates — not renovatebot
- **better-dx** provides shared dev tooling as peer dependencies — do not install its peers (e.g., `typescript`, `pickier`, `bun-plugin-dtsx`) separately if `better-dx` is already in `package.json`
- If `better-dx` is in `package.json`, ensure `bunfig.toml` includes `linker = "hoisted"`

## Commits

- Use conventional commit messages (e.g., `fix:`, `feat:`, `chore:`)
