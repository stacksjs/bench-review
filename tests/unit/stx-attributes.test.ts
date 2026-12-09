import { describe, expect, test } from 'bun:test'
import { join, relative } from 'node:path'
import { crowdedTags, formatAttributes, MAX_PER_LINE, tagsIn, templates } from '../../scripts/stx-attributes'

/**
 * At most three attributes on a line in a template tag: a tag that would put
 * more on one line gets one attribute per line. See scripts/stx-attributes.ts,
 * which also fixes what this finds: `bun run lint:attributes --fix`.
 */

const projectRoot = join(import.meta.dir, '../..')

// stx's {{-- --}} comments are not HTML, so an HTML parser would read a tag
// written inside one. Blanked, lines kept, for the parser below.
function withoutStxComments(source: string): string {
  return source.replace(/\{\{--[\s\S]*?--\}\}/g, comment => comment.replace(/[^\n]/g, ' '))
}

describe('attributes per line', () => {
  test(`no template puts more than ${MAX_PER_LINE} attributes on a line`, async () => {
    const files = await templates(projectRoot)
    expect(files.length).toBeGreaterThan(100)
    const found: string[] = []
    for (const file of files) {
      const source = await Bun.file(file).text()
      for (const { tag, line, count } of crowdedTags(source))
        found.push(`${relative(projectRoot, file)}:${line}: <${tag.name}> has ${count} attributes on one line`)
    }
    expect(found).toEqual([])
  })

  // The rule is only as good as its reading of the templates. Every tag an
  // HTML parser finds, the scanner must find too, so markup it cannot read
  // fails here rather than slipping past the rule.
  test('the scanner finds every tag an HTML parser finds', async () => {
    const differ: string[] = []
    for (const file of await templates(projectRoot)) {
      const source = await Bun.file(file).text()
      let elements = 0
      await new HTMLRewriter()
        .on('*', { element: () => { elements++ } })
        .transform(new Response(withoutStxComments(source)))
        .text()
      const found = tagsIn(source).length
      if (found !== elements)
        differ.push(`${relative(projectRoot, file)}: scanner ${found}, HTML parser ${elements}`)
    }
    expect(differ).toEqual([])
  })
})

describe('formatAttributes', () => {
  test('gives a crowded tag one attribute per line, and leaves its content where it was', () => {
    const source = [
      '<div>',
      '  <a href="/terms" target="_blank" rel="noopener" class="underline">Terms</a>',
      '</div>',
    ].join('\n')
    expect(formatAttributes(source)).toBe([
      '<div>',
      '  <a',
      '    href="/terms"',
      '    target="_blank"',
      '    rel="noopener"',
      '    class="underline"',
      '  >Terms</a>',
      '</div>',
    ].join('\n'))
  })

  test('closes a self-closing tag on its own line', () => {
    expect(formatAttributes('<Icon name="x" :size="16" color="#111" testID="icon" />')).toBe([
      '<Icon',
      '  name="x"',
      '  :size="16"',
      '  color="#111"',
      '  testID="icon"',
      '/>',
    ].join('\n'))
  })

  test('leaves a tag with three attributes alone', () => {
    const source = '<input id="email" type="email" x-model="email">'
    expect(formatAttributes(source)).toBe(source)
  })

  test('also splits a multi-line tag that has a crowded line', () => {
    const source = '<button\n  type="button" @click="go()" class="btn" x-disabled="busy"\n>Go</button>'
    expect(crowdedTags(source)).toHaveLength(1)
    expect(formatAttributes(source)).toBe('<button\n  type="button"\n  @click="go()"\n  class="btn"\n  x-disabled="busy"\n>Go</button>')
  })

  test('reads values with quotes and a > in them as one attribute', () => {
    const source = '<p @click="count() > 3 && go(\'next\')" class="a" title=\'say "hi"\' x-show="open">Hi</p>'
    expect(tagsIn(source)[0].attributes.map(a => a.text)).toEqual([
      '@click="count() > 3 && go(\'next\')"',
      'class="a"',
      'title=\'say "hi"\'',
      'x-show="open"',
    ])
  })

  test('leaves alone what only looks like a tag: script, comments and output', () => {
    const source = [
      '<script client>',
      '  const html = \'<a href="/" target="_blank" rel="noopener" class="x">\'',
      '</script>',
      '{{-- <a href="/" target="_blank" rel="noopener" class="x"> --}}',
      '<!-- <a href="/" target="_blank" rel="noopener" class="x"> -->',
      '<p>{{ count < limit ? \'<b a="1" b="2" c="3" d="4">\' : \'\' }}</p>',
    ].join('\n')
    expect(crowdedTags(source)).toEqual([])
    expect(formatAttributes(source)).toBe(source)
  })

  test('changes only whitespace inside tags, and a second pass changes nothing', async () => {
    for (const file of await templates(projectRoot)) {
      const source = await Bun.file(file).text()
      const once = formatAttributes(source)
      expect(once.replace(/\s+/g, '')).toBe(source.replace(/\s+/g, ''))
      expect(formatAttributes(once)).toBe(once)
    }
  })
})
