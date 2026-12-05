// Round-trip fuzzing for the YAML writer: whatever value Hatch writes into a
// .base file or a note's frontmatter must read back as the same value.
// Seeded, like the Markdown fuzz tests:
//   HATCH_FUZZ_SEED=1234 npx vitest run packages/yaml/src/fuzz.test.ts
import { describe, expect, it } from 'vitest'
import { forAll, type Rng } from '../../markdown/src/fuzz.ts'
import { parseYaml, stringifyYaml, type YamlValue } from './index.ts'

const STRINGS = [
  '',
  ' ',
  'plain',
  'two words',
  'café',
  '日本語',
  'emoji 🙂',
  'a: b',
  'a:b',
  'a #b',
  '#tag',
  '- item',
  '-',
  '?',
  ':',
  '[x]',
  '{a}',
  'a, b',
  "it's",
  'say "hi"',
  '"',
  "'",
  '\\',
  'back\\slash',
  'tab\there',
  ' lead',
  'trail ',
  'line\nbreak',
  'two\n\nblank',
  'ends\n',
  '\n',
  'cr\r\nlf',
  'true',
  'false',
  'yes',
  'no',
  'null',
  '~',
  'Null',
  '1',
  '-1',
  '1.5',
  '1e3',
  '0x10',
  '0o7',
  '.inf',
  '.nan',
  '007',
  '1_000',
  '2026-12-01',
  '12:30',
  '*alias',
  '&anchor',
  '!tag',
  '|',
  '>',
  '%',
  '@',
  '`',
  'file.hasTag("book")',
  'status != "done"',
  '===',
  '---',
  '...',
]
const KEYS = ['name', 'two words', 'formula.ppu', 'a: b', '#hash', '- dash', 'true', '1', '', 'café', "it's", 'key ', ' key', 'k"q']

function scalar(r: Rng): YamlValue {
  switch (r.int(5)) {
    case 0:
      return r.pick([true, false, null])
    case 1:
      return r.pick([0, 1, -1, 1.5, -0.25, 1e21, 123456789, 3.14159])
    default:
      return r.next() < 0.3 ? r.pick(STRINGS) + r.pick(STRINGS) : r.pick(STRINGS)
  }
}

function value(r: Rng, depth: number): YamlValue {
  const roll = depth > 3 ? 0 : r.int(4)
  if (roll === 2) return Array.from({ length: r.int(4) }, () => value(r, depth + 1))
  if (roll === 3) {
    const map: Record<string, YamlValue> = {}
    for (let i = r.int(4); i > 0; i--) map[r.pick(KEYS)] = value(r, depth + 1)
    return map
  }
  return scalar(r)
}

/** A top-level map, the way .base files and frontmatter use YAML */
function document(r: Rng): YamlValue {
  const map: Record<string, YamlValue> = {}
  for (let i = 1 + r.int(5); i > 0; i--) map[r.pick(KEYS)] = value(r, 1)
  return r.next() < 0.1 ? value(r, 0) : map
}

describe('yaml round-trip fuzz', () => {
  it('reads back what it writes', () => {
    forAll(document, (v) => {
      expect(parseYaml(stringifyYaml(v))).toEqual(v)
    })
  })

  it('writes the same text when it reads its own output', () => {
    forAll(document, (v) => {
      const once = stringifyYaml(v)
      expect(stringifyYaml(parseYaml(once))).toBe(once)
    })
  })
})
