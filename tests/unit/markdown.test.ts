import { describe, it, expect } from 'vitest'
import { parseMarkdown, serializeMarkdown, serializeBlock, type PMNode, type Resolver } from '../../src/editor/markdown'

const titles: Record<string, string> = { a1b2c3d4: 'Kahvinkeitto', e5f6a7b8: 'Pavut' }
const R: Resolver = {
  title: (id) => titles[id] ?? null,
  byTitle: (t) => Object.keys(titles).find((k) => titles[k] === t) ?? null,
}

const SAMPLES = [
  'Pelkkä kappale.\n',
  '# Otsikko\n\nTekstiä **lihava** ja *kursiivi* ja ~~yliviivattu~~ ja ==korostettu==.\n',
  '- yksi\n- kaksi\n  - sisennetty\n- kolme\n',
  '1. eka\n2. toka\n\na. aa\nb. bb\n\ni. roomalainen\nii. kaksi\n',
  '- [ ] tekemättä\n- [x] tehty\n',
  '```js\nconst a = 1\n\nconst b = 2\n```\n',
  '| a | b |\n|---|:--:|\n| 1 | 2 |\n',
  'Viittaus [[a1b2c3d4|Kahvinkeitto]] ja #tagi ja ![[e5f6a7b8|Pavut]] keskellä.\n',
  '![[e5f6a7b8|Pavut]]\n',
  '![[_liitteet/a1b2c3d4-kuva.png]]\n',
  '<div>html</div>\n\nTeksti[^1]\n\n[^1]: alaviite\n',
  'Otsikko\n=======\n\n    sisennetty koodi\n',
  '> lainaus\n> jatkuu\n',
  '***\n\n___\n',
  'Rivi\r\nToinen\r\n\r\nKolmas\r\n',
  '\n\n  Alussa tyhjää\n\n\n\nLopussa tyhjää\n\n\n',
  'Ilman rivinvaihtoa lopussa',
  '[linkki](https://example.com "otsikko") ja <https://example.org> ja `koodi *ei*`\n',
  '* tähti\n+ plus\n',
  'snake_case_sana ja \\*escape\\* ja 5 * 3\n',
]

describe('markdown round-trip', () => {
  for (const s of SAMPLES) {
    it(`keeps untouched text byte-identical: ${JSON.stringify(s).slice(0, 40)}`, () => {
      const { doc, meta } = parseMarkdown(s, R)
      expect(serializeMarkdown(doc, meta, R)).toBe(s)
    })
  }

  it('canonical serialization is stable (parse ∘ serialize is idempotent)', () => {
    for (const s of SAMPLES) {
      const { doc } = parseMarkdown(s, R)
      const once = serializeMarkdown(doc, null, R)
      const again = serializeMarkdown(parseMarkdown(once, R).doc, null, R)
      expect(again).toBe(once)
    }
  })

  it('rewrites only the edited block', () => {
    const s = '# A\n\n*  odd   bullet*\n\nkeep  this   spacing\n'
    const { doc, meta } = parseMarkdown(s, R)
    const content = doc.content as PMNode[]
    content[0] = { ...content[0], content: [{ type: 'text', text: 'B' }] }
    expect(serializeMarkdown(doc, meta, R)).toBe('# B\n\n*  odd   bullet*\n\nkeep  this   spacing\n')
  })

  it('reads tab-indented lists (Obsidian) as nested lists', () => {
    const { doc } = parseMarkdown('- Tradeoff\n\t- yksi\n\t- kaksi\n- Luonne\n\t- kolme\n', R)
    expect(doc.content!.length).toBe(1)
    const list = doc.content![0]
    expect(list.type).toBe('bulletList')
    expect(list.content!.length).toBe(2)
    const sub = list.content![0].content![1]
    expect(sub.type).toBe('bulletList')
    expect(sub.content!.length).toBe(2)
  })

  it('reads letter and roman lists written by earlier versions as numbered lists', () => {
    const a = parseMarkdown('a. yksi\nb. kaksi\n', R).doc.content![0]
    expect(a.type).toBe('orderedList')
    expect(a.attrs!.start).toBe(1)
    const c = parseMarkdown('c. kolme\n', R).doc.content![0]
    expect(c.attrs!.start).toBe(3)
    const r = parseMarkdown('i. yksi\nii. kaksi\n', R).doc
    expect(r.content![0].type).toBe('orderedList')
    expect(serializeBlock(r.content![0], R)).toBe('1. yksi\n2. kaksi')
  })

  it('writes references with id and current title', () => {
    const node: PMNode = { type: 'paragraph', content: [{ type: 'wikiLink', attrs: { id: 'a1b2c3d4', label: 'vanha' } }] }
    expect(serializeBlock(node, R)).toBe('[[a1b2c3d4|Kahvinkeitto]]')
  })

  it('keeps a link text of its own (an inflected name) and shows the title otherwise', () => {
    const s = 'Keitä [[a1b2c3d4|kahvinkeittoa]] ja [[a1b2c3d4|Kahvinkeitto]].\n'
    const { doc, meta } = parseMarkdown(s, R)
    const links = doc.content![0].content!.filter((n) => n.type === 'wikiLink')
    expect(links.map((l) => l.attrs!.alias)).toEqual(['kahvinkeittoa', null])
    expect(serializeMarkdown(doc, meta, R)).toBe(s)
  })

  it('resolves [[Title]] without id but keeps the text', () => {
    const s = 'Katso [[Pavut]].\n'
    const { doc, meta } = parseMarkdown(s, R)
    const link = doc.content![0].content!.find((n) => n.type === 'wikiLink')!
    expect(link.attrs!.id).toBe('e5f6a7b8')
    expect(serializeMarkdown(doc, meta, R)).toBe(s)
  })

  it('does not treat code as tags or references', () => {
    const { doc } = parseMarkdown('`#eitagi [[x]]`\n', R)
    expect(doc.content![0].content!.every((n) => n.type === 'text')).toBe(true)
  })

  it('escapes markup characters typed as plain text', () => {
    const node: PMNode = { type: 'paragraph', content: [{ type: 'text', text: '*ei* #eitagi [x] - viiva' }] }
    const md = serializeBlock(node, R)
    const back = parseMarkdown(md + '\n', R).doc.content![0].content!
    expect(back).toEqual([{ type: 'text', text: '*ei* #eitagi [x] - viiva' }])
  })
})

describe('list output (Obsidian-compatible)', () => {
  const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
  const li = (text: string, ...sub: PMNode[]): PMNode => ({ type: 'listItem', content: [p(text), ...sub] })

  it('writes nested numbered lists with numbers, indented with a tab', () => {
    const doc: PMNode = {
      type: 'doc',
      content: [{ type: 'orderedList', attrs: { start: 1 }, content: [li('eka', { type: 'orderedList', attrs: { start: 1 }, content: [li('ali', { type: 'orderedList', attrs: { start: 1 }, content: [li('syvä')] })] })] }],
    }
    const md = serializeMarkdown(doc, null)
    expect(md).toBe('1. eka\n\t1. ali\n\t\t1. syvä\n')
    const back = parseMarkdown(md).doc.content![0]
    expect(back.content![0].content![1].type).toBe('orderedList')
    expect(back.content![0].content![1].content![0].content![1].type).toBe('orderedList')
  })

  it('indents bullets and tasks with tabs, as Obsidian does', () => {
    const doc: PMNode = {
      type: 'doc',
      content: [
        { type: 'bulletList', content: [li('yksi', { type: 'bulletList', content: [li('kaksi')] })] },
        { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [p('tee'), { type: 'bulletList', content: [li('osa')] }] }] },
      ],
    }
    expect(serializeMarkdown(doc, null)).toBe('- yksi\n\t- kaksi\n\n- [ ] tee\n\t- osa\n')
  })

  it('indents with spaces after a marker longer than a tab', () => {
    const doc: PMNode = { type: 'doc', content: [{ type: 'orderedList', attrs: { start: 100 }, content: [li('sata', { type: 'bulletList', content: [li('ali')] })] }] }
    const md = serializeMarkdown(doc, null)
    expect(md).toBe('100. sata\n     - ali\n')
    expect(parseMarkdown(md).doc.content![0].content![0].content![1].type).toBe('bulletList')
  })
})
