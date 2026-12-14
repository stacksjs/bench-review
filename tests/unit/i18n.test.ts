import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

const projectRoot = join(import.meta.dir, '../..')

function extractDictionary(source: string, constName: string): Record<string, string> {
  const startMatch = source.match(new RegExp(`const\\s+${constName}:\\s*Record<string,\\s*string>\\s*=\\s*\\{`))
  if (!startMatch || startMatch.index === undefined)
    throw new Error(`Could not find dictionary ${constName}`)
  const startIdx = startMatch.index + startMatch[0].length
  let depth = 1
  let i = startIdx
  while (i < source.length && depth > 0) {
    const ch = source[i]
    if (ch === '{') depth++
    else if (ch === '}') depth--
    i++
  }
  const block = source.slice(startIdx, i - 1)
  const out: Record<string, string> = {}
  const entryRe = /'([^']+)':\s*'((?:\\'|[^'])*)'/g
  let m: RegExpExecArray | null
  while ((m = entryRe.exec(block)) !== null)
    out[m[1]] = m[2].replace(/\\'/g, '\'')
  return out
}

function placeholdersOf(text: string): string[] {
  return Array.from(text.matchAll(/\{([a-zA-Z0-9_]+)\}/g), m => m[1]).sort()
}

describe('i18n English & Spanish dictionaries', () => {
  test('EN and ES dictionaries have identical key sets and non-empty values', async () => {
    const source = await Bun.file(join(projectRoot, 'resources/stores/i18n.ts')).text()
    const en = extractDictionary(source, 'EN')
    const es = extractDictionary(source, 'ES')

    const enKeys = Object.keys(en).sort()
    const esKeys = Object.keys(es).sort()

    expect(enKeys.length).toBeGreaterThan(100)
    expect(esKeys).toEqual(enKeys)

    for (const key of enKeys) {
      expect(en[key].trim().length, `EN key "${key}" is empty`).toBeGreaterThan(0)
      expect(es[key].trim().length, `ES key "${key}" is empty`).toBeGreaterThan(0)
      expect(placeholdersOf(es[key]), `Placeholder mismatch on key "${key}"`).toEqual(placeholdersOf(en[key]))
    }
  })

  test('resources/lang/en.yml and resources/lang/es.yml exist and have matching keys', async () => {
    const enYml = await Bun.file(join(projectRoot, 'resources/lang/en.yml')).text()
    const esYml = await Bun.file(join(projectRoot, 'resources/lang/es.yml')).text()

    const keysOf = (yml: string): string[] => yml
      .split('\n')
      .map(line => line.match(/^(\s*[a-z0-9_]+):/)?.[1] ?? '')
      .filter(Boolean)

    expect(keysOf(esYml)).toEqual(keysOf(enYml))
  })
})
