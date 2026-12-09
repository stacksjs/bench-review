import { readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * At most three attributes on a line in a template tag.
 *
 * A component with every option on one line reads badly and diffs worse: a
 * change to one prop shows as a change to the whole tag. A tag that would put
 * more than three attributes on a line gets one attribute per line instead,
 * the shape most multi-line tags here already have:
 *
 *   <StxLink
 *     x-to="`/article/${review.id}`"
 *     class="text-gray-600 text-sm"
 *   >
 *
 * Only the whitespace inside a tag changes. Text around the tag is left alone,
 * so nothing a page renders moves.
 *
 *   bun run lint:attributes          list the tags that break the rule
 *   bun run lint:attributes --fix    rewrite them
 *
 * tests/unit/stx-attributes.test.ts runs the same check. resources/emails/ is
 * left out: no tag there spans lines yet, and a change to an email template
 * cannot be checked here without sending mail.
 */

export const MAX_PER_LINE = 3

export interface Tag {
  name: string
  /** Offset of the opening `<`. */
  start: number
  /** Offset just past the closing `>`. */
  end: number
  /** Each attribute as written, name through value, with its offsets. */
  attributes: { start: number, end: number, text: string }[]
  selfClosing: boolean
}

// Elements whose content is text, not markup: a `<` inside them is no tag.
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp'])

/** Every opening tag in a template, in order. */
export function tagsIn(source: string): Tag[] {
  const tags: Tag[] = []
  let i = 0
  while (i < source.length) {
    const skipTo = skipNonMarkup(source, i)
    if (skipTo !== i) {
      i = skipTo
      continue
    }
    if (source[i] === '<' && /[A-Z]/i.test(source[i + 1] ?? '')) {
      const tag = readTag(source, i)
      if (tag) {
        tags.push(tag)
        i = tag.end
        const name = tag.name.toLowerCase()
        if (RAW_TEXT.has(name) && !tag.selfClosing) {
          const close = source.toLowerCase().indexOf(`</${name}`, i)
          i = close < 0 ? source.length : close
        }
        continue
      }
    }
    i++
  }
  return tags
}

// Comments, {{ }} and {!! !!} output, and the arguments of a directive such as
// @if(...) can hold a `<` that starts no tag. Returns where they end, or `i`.
function skipNonMarkup(source: string, i: number): number {
  for (const [open, close] of [['{{--', '--}}'], ['<!--', '-->'], ['{!!', '!!}'], ['{{', '}}']]) {
    if (source.startsWith(open, i)) {
      const end = source.indexOf(close, i + open.length)
      return end < 0 ? source.length : end + close.length
    }
  }
  const directive = /^@[a-z]+\s*\(/i.exec(source.slice(i, i + 40))
  if (directive)
    return closingParen(source, i + directive[0].length - 1)
  return i
}

function closingParen(source: string, open: number): number {
  let depth = 0
  for (let i = open; i < source.length; i++) {
    const ch = source[i]
    if (ch === '"' || ch === '\'' || ch === '`') {
      const end = source.indexOf(ch, i + 1)
      if (end < 0)
        return source.length
      i = end
    }
    else if (ch === '(') {
      depth++
    }
    else if (ch === ')' && --depth === 0) {
      return i + 1
    }
  }
  return source.length
}

function readTag(source: string, start: number): Tag | null {
  const name = /^<([a-z][\w.:-]*)/i.exec(source.slice(start, start + 120))
  if (!name)
    return null
  const attributes: Tag['attributes'] = []
  let i = start + name[0].length
  while (i < source.length) {
    while (/\s/.test(source[i] ?? ''))
      i++
    if (source[i] === '>')
      return { name: name[1], start, end: i + 1, attributes, selfClosing: false }
    if (source.startsWith('/>', i))
      return { name: name[1], start, end: i + 2, attributes, selfClosing: true }
    const attrStart = i
    while (i < source.length && !/[\s"'>=]/.test(source[i]) && !source.startsWith('/>', i))
      i++
    // A quote or `=` where a name should be: not a tag this can read.
    if (i === attrStart)
      return null
    let j = i
    while (/\s/.test(source[j] ?? ''))
      j++
    if (source[j] === '=') {
      j++
      while (/\s/.test(source[j] ?? ''))
        j++
      const quote = source[j]
      if (quote === '"' || quote === '\'') {
        const close = source.indexOf(quote, j + 1)
        if (close < 0)
          return null
        i = close + 1
      }
      else {
        while (j < source.length && !/[\s>]/.test(source[j]))
          j++
        i = j
      }
    }
    attributes.push({ start: attrStart, end: i, text: source.slice(attrStart, i) })
  }
  return null
}

function lineOf(source: string, offset: number): number {
  let line = 1
  for (let i = source.indexOf('\n'); i >= 0 && i < offset; i = source.indexOf('\n', i + 1))
    line++
  return line
}

/** The most attributes any one line of the tag holds. */
function mostOnALine(source: string, tag: Tag): number {
  const perLine = new Map<number, number>()
  for (const attribute of tag.attributes) {
    const line = lineOf(source, attribute.start)
    perLine.set(line, (perLine.get(line) ?? 0) + 1)
  }
  return Math.max(0, ...perLine.values())
}

/** Tags that put more than MAX_PER_LINE attributes on a line. */
export function crowdedTags(source: string): { tag: Tag, line: number, count: number }[] {
  return tagsIn(source)
    .map(tag => ({ tag, line: lineOf(source, tag.start), count: mostOnALine(source, tag) }))
    .filter(found => found.count > MAX_PER_LINE)
}

/** The template with every crowded tag given one attribute per line. */
export function formatAttributes(source: string): string {
  let out = source
  // From the end, so the offsets of the tags still to do stay true.
  for (const { tag } of crowdedTags(source).reverse()) {
    const lineStart = source.lastIndexOf('\n', tag.start - 1) + 1
    const indent = /^[ \t]*/.exec(source.slice(lineStart))?.[0] ?? ''
    const lines = [`<${tag.name}`, ...tag.attributes.map(a => `${indent}  ${a.text}`), `${indent}${tag.selfClosing ? '/>' : '>'}`]
    out = out.slice(0, tag.start) + lines.join('\n') + out.slice(tag.end)
  }
  return out
}

/** The templates the rule covers: resources/ but its emails. */
export async function templates(root: string): Promise<string[]> {
  const files: string[] = []
  for await (const file of new Bun.Glob('resources/**/*.stx').scan({ cwd: root })) {
    if (!file.startsWith('resources/emails/'))
      files.push(join(root, file))
  }
  return files.sort()
}

if (import.meta.main) {
  const root = process.cwd()
  const fix = process.argv.includes('--fix')
  let count = 0
  for (const file of await templates(root)) {
    const source = readFileSync(file, 'utf8')
    const found = crowdedTags(source)
    if (!found.length)
      continue
    count += found.length
    if (fix) {
      writeFileSync(file, formatAttributes(source))
      console.log(`${relative(root, file)}: ${found.length} tag${found.length === 1 ? '' : 's'} rewritten`)
    }
    else {
      for (const { tag, line, count: most } of found)
        console.error(`${relative(root, file)}:${line}: <${tag.name}> has ${most} attributes on one line (at most ${MAX_PER_LINE})`)
    }
  }
  if (!fix && count) {
    console.error(`\n${count} tag${count === 1 ? '' : 's'} with more than ${MAX_PER_LINE} attributes on a line. Run: bun run lint:attributes --fix`)
    process.exit(1)
  }
  if (!count)
    console.log(`No tag puts more than ${MAX_PER_LINE} attributes on a line.`)
}
