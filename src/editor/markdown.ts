// Markdown ⇄ ProseMirror JSON for the editor.
//
// Fidelity rule: every top-level block remembers its exact source text
// (`md`), its canonical serialization at load time (`canon`) and its index
// (`mdi`). When saving, a block whose canonical form is unchanged is written
// back from its original source, and the original separators are kept
// between untouched neighbours. So an unedited file stays byte-identical and
// an edit only rewrites the blocks that changed. Markdown the editor does not
// understand (HTML, footnotes, reference definitions, setext headings,
// indented code …) becomes a `rawBlock` that is written back verbatim.

export type PMNode = { type: string; attrs?: Record<string, any>; content?: PMNode[]; text?: string; marks?: { type: string; attrs?: Record<string, any> }[] }

export interface MdMeta {
  lead: string
  trail: string
  gaps: string[] // gaps[i] = text between block i and i+1
  count: number
  /** canonical serialization per source block index, as loaded into the editor */
  canon?: (string | null)[]
}

export interface Resolver {
  /** title of a page id (for labels); null if unknown */
  title(id: string): string | null
  /** id of a page by title (for [[Title]] written without id) */
  byTitle(t: string): string | null
}

const nullResolver: Resolver = { title: () => null, byTitle: () => null }

// ------------------------------------------------------------------ helpers

const RE_FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/
const RE_ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/
const RE_HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const RE_LI = /^([ \t]*)([-*+]|\d{1,9}[.)]|[a-z][.)]|[ivxlcdm]{1,6}[.)])[ \t]+(.*)$/
const RE_LI_EMPTY = /^([ \t]*)([-*+]|\d{1,9}[.)]|[a-z][.)]|[ivxlcdm]{1,6}[.)])[ \t]*$/
const RE_TASK = /^\[([ xX])\][ \t]+(.*)$/
const RE_TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/
const RE_EMBED_LINE = /^!\[\[([^\[\]|\n]+)(?:\|([^\[\]\n]*))?\]\][ \t]*$/
const RE_HTML = /^ {0,3}<(?:[a-zA-Z][a-zA-Z0-9-]*|!--|\/[a-zA-Z]|\?|!)/
const RE_DEF = /^ {0,3}\[(?:\^[^\]]+|[^\]]+)\]:/
const RE_SETEXT = /^ {0,3}(=+|-+)[ \t]*$/

export function isAttachmentTarget(t: string) {
  return t.includes('/') || /\.(png|jpe?g|webp|gif|svg|m4a|opus|ogg|weba|mp3|wav|webm|mp4|pdf)$/i.test(t)
}

export function attachmentKind(p: string): 'image' | 'drawing' | 'audio' | 'video' | 'file' {
  const l = p.toLowerCase()
  if (l.endsWith('.excalidraw.svg')) return 'drawing'
  if (/\.(png|jpe?g|webp|gif|svg)$/.test(l)) return 'image'
  if (/\.(m4a|opus|ogg|weba|mp3|wav)$/.test(l)) return 'audio'
  if (/\.(mp4|webm)$/.test(l)) return 'video'
  return 'file'
}

/** Width of a line's leading whitespace; a tab moves to the next multiple of 4 (CommonMark). Obsidian indents lists with tabs. */
function indentWidth(ws: string) {
  let c = 0
  for (const ch of ws) c = ch === '\t' ? c + 4 - (c % 4) : c + 1
  return c
}

/** Letters and roman numerals are read from files written by earlier versions of the app (and are written back as numbers). */
function listTypeOf(marker: string, first: boolean): 'b' | 'n' | 'a' | 'r' {
  if (/^[-*+]$/.test(marker)) return 'b'
  if (/^\d/.test(marker)) return 'n'
  const m = marker.slice(0, -1)
  if (first) return m === 'i' || (m.length > 1 && /^[ivxlcdm]+$/.test(m)) ? 'r' : 'a'
  return m.length > 1 ? 'r' : 'a'
}

function fromRoman(s: string) {
  const v: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const a = v[s[i]] || 0
    const b = v[s[i + 1]] || 0
    n += a < b ? -a : a
  }
  return n
}

function markerStart(marker: string, lt: string): number {
  const m = marker.slice(0, -1)
  if (lt === 'n') return parseInt(m, 10) || 1
  if (lt === 'a') return m.charCodeAt(0) - 96
  if (lt === 'r') return fromRoman(m) || 1
  return 1
}

// ------------------------------------------------------------------ inline

type Mark = { type: string; attrs?: Record<string, any> }

function pushText(out: PMNode[], text: string, marks: Mark[]) {
  if (!text) return
  const last = out[out.length - 1]
  if (last && last.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(marks)) {
    last.text += text
    return
  }
  const n: PMNode = { type: 'text', text }
  if (marks.length) n.marks = marks.map((m) => ({ ...m }))
  out.push(n)
}

const PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/

/** Parses inline markdown into PM inline nodes. */
export function parseInline(src: string, R: Resolver = nullResolver, marks: Mark[] = []): PMNode[] {
  const out: PMNode[] = []
  let i = 0
  let buf = ''
  const flush = () => {
    pushText(out, buf, marks)
    buf = ''
  }
  const n = src.length
  while (i < n) {
    const c = src[i]
    // escapes
    if (c === '\\' && i + 1 < n && PUNCT.test(src[i + 1])) {
      buf += src[i + 1]
      i += 2
      continue
    }
    // line break
    if (c === '\n') {
      flush()
      out.push({ type: 'hardBreak' })
      i++
      continue
    }
    // code span
    if (c === '`') {
      let run = 1
      while (src[i + run] === '`') run++
      const fence = '`'.repeat(run)
      const end = src.indexOf(fence, i + run)
      if (end > 0 && src[end + run] !== '`') {
        flush()
        let code = src.slice(i + run, end)
        if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1)
        out.push({ type: 'text', text: code, marks: [...marks.map((m) => ({ ...m })), { type: 'code' }] })
        i = end + run
        continue
      }
      buf += fence
      i += run
      continue
    }
    // wiki link / inline embed
    if ((c === '[' && src[i + 1] === '[') || (c === '!' && src[i + 1] === '[' && src[i + 2] === '[')) {
      const emb = c === '!'
      const start = i + (emb ? 3 : 2)
      const end = src.indexOf(']]', start)
      const inner = end > 0 ? src.slice(start, end) : ''
      if (end > 0 && inner && !/[\[\]\n]/.test(inner)) {
        const bar = inner.indexOf('|')
        const target = (bar >= 0 ? inner.slice(0, bar) : inner).trim()
        const label = bar >= 0 ? inner.slice(bar + 1) : null
        if (target) {
          flush()
          if (emb && isAttachmentTarget(target)) {
            out.push({ type: 'inlineAttachment', attrs: { path: target } })
          } else {
            const known = R.title(target) !== null
            const id = known ? target : R.byTitle(target)
            const attrs: Record<string, unknown> = { id: id ?? null, label: label ?? (known ? null : target), raw: label === null && !known ? target : null }
            // a link's own text (e.g. the name inflected to fit the sentence): anything other than the page's title
            if (!emb) {
              const title = id ? R.title(id) : null
              attrs.alias = id && title !== null && label !== null && label.trim() && label !== title ? label : null
            }
            out.push({ type: emb ? 'inlineEmbed' : 'wikiLink', attrs })
          }
          i = end + 2
          continue
        }
      }
    }
    // tags
    if (c === '#' && (i === 0 || /[\s(\[]/.test(src[i - 1]))) {
      const m = /^#([\p{L}\p{N}_-]+)/u.exec(src.slice(i))
      if (m) {
        let tag = m[1]
        while (tag.length && /[-_]$/.test(tag)) tag = tag.slice(0, -1)
        if (tag && /\p{L}/u.test(tag)) {
          flush()
          out.push({ type: 'tag', attrs: { name: tag } })
          i += 1 + tag.length
          continue
        }
      }
    }
    // link [text](url)
    if (c === '[' && src[i + 1] !== '[' && src[i + 1] !== '^') {
      const m = /^\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/.exec(src.slice(i))
      if (m) {
        flush()
        const inner = parseInline(m[1], R, [...marks, { type: 'link', attrs: { href: m[2], title: m[3] ?? null } }])
        out.push(...inner)
        i += m[0].length
        continue
      }
    }
    // autolink <https://…>
    if (c === '<') {
      const m = /^<(https?:\/\/[^>\s]+)>/.exec(src.slice(i))
      if (m) {
        flush()
        out.push({ type: 'text', text: m[1], marks: [...marks.map((x) => ({ ...x })), { type: 'link', attrs: { href: m[1], title: null, auto: true } }] })
        i += m[0].length
        continue
      }
    }
    // emphasis-like delimiters
    const delims: [string, string][] = [
      ['**', 'bold'],
      ['__', 'bold'],
      ['~~', 'strike'],
      ['==', 'highlight'],
      ['*', 'italic'],
      ['_', 'italic'],
    ]
    let matched = false
    for (const [d, type] of delims) {
      if (!src.startsWith(d, i)) continue
      if (d.length === 1 && src[i + 1] === d) continue
      const next = src[i + d.length]
      if (!next || /\s/.test(next)) continue
      if (d[0] === '_' && i > 0 && /[\p{L}\p{N}]/u.test(src[i - 1])) continue
      // find closing delimiter
      let j = i + d.length
      let found = -1
      while (j < n) {
        if (src[j] === '\\') {
          j += 2
          continue
        }
        if (src[j] === '`') {
          const e = src.indexOf('`', j + 1)
          if (e > 0) {
            j = e + 1
            continue
          }
        }
        if (src[j] === '\n' && src[j + 1] === '\n') break
        if (src.startsWith(d, j) && !/\s/.test(src[j - 1]) && j > i + d.length) {
          if (d.length === 1 && src[j + 1] === d) {
            j += 2
            continue
          }
          if (d[0] === '_' && /[\p{L}\p{N}]/u.test(src[j + 1] ?? '')) {
            j++
            continue
          }
          found = j
          break
        }
        j++
      }
      if (found < 0) continue
      flush()
      out.push(...parseInline(src.slice(i + d.length, found), R, [...marks, { type, attrs: d[0] === '_' ? { u: true } : undefined }]))
      i = found + d.length
      matched = true
      break
    }
    if (matched) continue
    buf += c
    i++
  }
  flush()
  return out
}

// ------------------------------------------------------------------ blocks

interface Line {
  text: string
  start: number
  end: number // exclusive, without newline
}

function splitLines(src: string): Line[] {
  const out: Line[] = []
  let pos = 0
  while (pos <= src.length) {
    const nl = src.indexOf('\n', pos)
    const end = nl < 0 ? src.length : nl
    let text = src.slice(pos, end)
    let e = end
    if (text.endsWith('\r')) {
      text = text.slice(0, -1)
      e = end - 1
    }
    out.push({ text, start: pos, end: e })
    if (nl < 0) break
    pos = nl + 1
  }
  // a final empty line after a trailing newline is not a line
  if (out.length && out[out.length - 1].text === '' && src.endsWith('\n')) out.pop()
  return out
}

const blank = (l: Line | undefined) => !!l && l.text.trim() === ''

interface Block {
  node: PMNode
  start: number
  end: number
}

function tableCells(row: string): string[] {
  let r = row.trim()
  if (r.startsWith('|')) r = r.slice(1)
  if (r.endsWith('|') && !r.endsWith('\\|')) r = r.slice(0, -1)
  const cells: string[] = []
  let cur = ''
  for (let i = 0; i < r.length; i++) {
    if (r[i] === '\\' && r[i + 1] === '|') {
      cur += '\\|'
      i++
      continue
    }
    if (r[i] === '`') {
      const e = r.indexOf('`', i + 1)
      if (e > 0) {
        cur += r.slice(i, e + 1)
        i = e
        continue
      }
    }
    if (r[i] === '|') {
      cells.push(cur.trim())
      cur = ''
    } else cur += r[i]
  }
  cells.push(cur.trim())
  return cells
}

function paragraphOf(text: string, R: Resolver): PMNode {
  const content = parseInline(text, R)
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' }
}

interface Item {
  indent: number
  marker: string
  text: string
  task: null | boolean
  extra: string[]
}

function buildLists(items: Item[], R: Resolver): PMNode[] {
  // builds nested lists from items with indents
  let i = 0
  const build = (indent: number): PMNode => {
    const first = items[i]
    const isTask = first.task !== null
    const lt = listTypeOf(first.marker, true)
    const listItems: PMNode[] = []
    while (i < items.length && items[i].indent >= indent) {
      const it = items[i]
      if (it.indent > indent) {
        // deeper item without a parent at this level – attach to last item
        const sub = build(it.indent)
        const last = listItems[listItems.length - 1]
        if (last) last.content!.push(sub)
        else listItems.push({ type: isTask ? 'taskItem' : 'listItem', attrs: isTask ? { checked: false } : {}, content: [{ type: 'paragraph' }, sub] })
        continue
      }
      // a sibling of a different kind (task vs normal or other marker family) ends this list
      const kindNow = it.task !== null
      const ltNow = listTypeOf(it.marker, false)
      if (listItems.length && (kindNow !== isTask || (lt === 'b') !== (ltNow === 'b'))) break
      i++
      const text = [it.text, ...it.extra].join('\n')
      const content: PMNode[] = [paragraphOf(text, R)]
      while (i < items.length && items[i].indent > indent) content.push(build(items[i].indent))
      listItems.push(isTask ? { type: 'taskItem', attrs: { checked: !!it.task }, content } : { type: 'listItem', content })
    }
    if (isTask) return { type: 'taskList', content: listItems }
    if (lt === 'b') return { type: 'bulletList', attrs: { marker: first.marker }, content: listItems }
    return { type: 'orderedList', attrs: { start: markerStart(first.marker, lt), delim: first.marker.slice(-1) }, content: listItems }
  }
  const out: PMNode[] = []
  while (i < items.length) out.push(build(items[i].indent))
  return out
}

function parseBlocks(src: string, R: Resolver, base = 0): Block[] {
  const lines = splitLines(src)
  const blocks: Block[] = []
  let i = 0
  const add = (node: PMNode, a: number, b: number) => blocks.push({ node, start: base + lines[a].start, end: base + lines[b].end })
  const raw = (a: number, b: number) => add({ type: 'rawBlock', content: [{ type: 'text', text: src.slice(lines[a].start, lines[b].end) }] }, a, b)

  const startsBlock = (l: Line, inPara: boolean): boolean => {
    const t = l.text
    if (RE_FENCE.test(t) || RE_ATX.test(t) || RE_EMBED_LINE.test(t.trim()) || /^ {0,3}>/.test(t)) return true
    if (RE_HR.test(t) && !inPara) return true
    if (RE_HTML.test(t)) return true
    const li = RE_LI.exec(t)
    if (li && indentWidth(li[1]) < 4) {
      // in CommonMark only bullets and lists starting at 1 interrupt a paragraph
      if (!inPara) return true
      return /^[-*+]$/.test(li[2]) || li[2] === '1.' || li[2] === '1)'
    }
    return false
  }

  while (i < lines.length) {
    const l = lines[i]
    const t = l.text
    if (blank(l)) {
      i++
      continue
    }
    // fenced code
    const f = RE_FENCE.exec(t)
    if (f && !(f[2][0] === '`' && f[3].includes('`'))) {
      const fence = f[2]
      let j = i + 1
      while (j < lines.length && !new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`).test(lines[j].text)) j++
      const end = Math.min(j, lines.length - 1)
      const closed = j < lines.length
      const indent = f[1].length
      const body = lines
        .slice(i + 1, closed ? j : lines.length)
        .map((x) => x.text.replace(new RegExp(`^ {0,${indent}}`), ''))
        .join('\n')
      if (!closed || indent > 0) raw(i, end)
      else add({ type: 'codeBlock', attrs: { language: f[3].trim() || null, fence }, content: body ? [{ type: 'text', text: body }] : undefined }, i, end)
      i = end + 1
      continue
    }
    // heading
    const h = RE_ATX.exec(t)
    if (h) {
      const content = parseInline((h[2] ?? '').trim(), R)
      add({ type: 'heading', attrs: { level: h[1].length }, content: content.length ? content : undefined }, i, i)
      i++
      continue
    }
    // embed line
    const em = RE_EMBED_LINE.exec(t.trim())
    if (em && t === t.trimStart()) {
      const target = em[1].trim()
      if (isAttachmentTarget(target)) add({ type: 'attachment', attrs: { path: target } }, i, i)
      else {
        const known = R.title(target) !== null
        const id = known ? target : R.byTitle(target)
        add({ type: 'embedBlock', attrs: { id: id ?? target, label: em[2] ?? null } }, i, i)
      }
      i++
      continue
    }
    // horizontal rule
    if (RE_HR.test(t)) {
      add({ type: 'horizontalRule', attrs: { src: t.trim() } }, i, i)
      i++
      continue
    }
    // table
    if (t.includes('|') && i + 1 < lines.length && RE_TABLE_SEP.test(lines[i + 1].text) && lines[i + 1].text.includes('-')) {
      const head = tableCells(t)
      const sep = tableCells(lines[i + 1].text)
      if (head.length === sep.length) {
        let j = i + 2
        const rows: string[][] = []
        while (j < lines.length && !blank(lines[j]) && lines[j].text.includes('|')) {
          rows.push(tableCells(lines[j].text))
          j++
        }
        const align = sep.map((s) => (s.startsWith(':') && s.endsWith(':') ? 'center' : s.endsWith(':') ? 'right' : s.startsWith(':') ? 'left' : null))
        const cell = (type: string, txt: string, k: number) => ({
          type,
          attrs: { align: align[k] ?? null },
          content: [paragraphOf(txt.replace(/\\\|/g, '|'), R)],
        })
        const trs: PMNode[] = [{ type: 'tableRow', content: head.map((c, k) => cell('tableHeader', c, k)) }]
        for (const r of rows) {
          const cells = head.map((_, k) => r[k] ?? '')
          trs.push({ type: 'tableRow', content: cells.map((c, k) => cell('tableCell', c, k)) })
        }
        add({ type: 'table', content: trs }, i, j - 1)
        i = j
        continue
      }
    }
    // blockquote
    if (/^ {0,3}>/.test(t)) {
      let j = i
      while (j < lines.length && /^ {0,3}>/.test(lines[j].text)) j++
      const inner = lines
        .slice(i, j)
        .map((x) => x.text.replace(/^ {0,3}> ?/, ''))
        .join('\n')
      const sub = parseBlocks(inner, R).map((b) => b.node)
      if (sub.some((n) => n.type === 'rawBlock' || n.type === 'table')) raw(i, j - 1)
      else add({ type: 'blockquote', content: sub.length ? sub : [{ type: 'paragraph' }] }, i, j - 1)
      i = j
      continue
    }
    // list
    const li = RE_LI.exec(t) || RE_LI_EMPTY.exec(t)
    if (li && indentWidth(li[1]) < 4) {
      const items: Item[] = []
      let j = i
      let ok = true
      while (j < lines.length && !blank(lines[j])) {
        const m = RE_LI.exec(lines[j].text) || RE_LI_EMPTY.exec(lines[j].text)
        if (m) {
          const body = m[3] ?? ''
          const tk = RE_TASK.exec(body) || (/^\[([ xX])\]$/.test(body) ? [body, body[1], ''] : null)
          items.push({ indent: indentWidth(m[1]), marker: m[2], text: tk ? tk[2] : body, task: tk ? tk[1] !== ' ' : null, extra: [] })
        } else if (items.length && /^ {2,}\S/.test(lines[j].text) && !RE_FENCE.test(lines[j].text.trim())) {
          items[items.length - 1].extra.push(lines[j].text.trim())
        } else if (items.length && startsBlock(lines[j], false)) {
          break
        } else if (items.length) {
          // lazy continuation line
          items[items.length - 1].extra.push(lines[j].text.trim())
        } else {
          ok = false
          break
        }
        j++
      }
      if (ok && items.length) {
        const lists = buildLists(items, R)
        if (lists.length === 1) add(lists[0], i, j - 1)
        else raw(i, j - 1)
        i = j
        continue
      }
    }
    // html block, definitions, indented code → raw until blank line
    if (RE_HTML.test(t) || RE_DEF.test(t) || /^( {4}|\t)/.test(t)) {
      let j = i
      while (j + 1 < lines.length && !blank(lines[j + 1])) j++
      raw(i, j)
      i = j + 1
      continue
    }
    // paragraph
    let j = i
    while (j + 1 < lines.length && !blank(lines[j + 1]) && !startsBlock(lines[j + 1], true)) {
      if (RE_SETEXT.test(lines[j + 1].text)) break
      if (lines[j + 1].text.includes('|') && j + 2 < lines.length && RE_TABLE_SEP.test(lines[j + 2].text)) break
      j++
    }
    if (j + 1 < lines.length && RE_SETEXT.test(lines[j + 1].text) && !RE_LI.test(lines[j + 1].text)) {
      raw(i, j + 1)
      i = j + 2
      continue
    }
    const text = lines
      .slice(i, j + 1)
      .map((x) => x.text)
      .join('\n')
    add(paragraphOf(text, R), i, j)
    i = j + 1
  }
  return blocks
}

export function parseMarkdown(src: string, R: Resolver = nullResolver): { doc: PMNode; meta: MdMeta } {
  const blocks = parseBlocks(src, R)
  const gaps: string[] = []
  for (let k = 0; k + 1 < blocks.length; k++) gaps.push(src.slice(blocks[k].end, blocks[k + 1].start))
  const lead = blocks.length ? src.slice(0, blocks[0].start) : ''
  const trail = blocks.length ? src.slice(blocks[blocks.length - 1].end) : src
  const content = blocks.map((b, k) => {
    const md = src.slice(b.start, b.end)
    const node: PMNode = { ...b.node, attrs: { ...(b.node.attrs ?? {}), md, mdi: k } }
    node.attrs!.canon = serializeBlock(node, R)
    return node
  })
  return { doc: { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }, meta: { lead, trail, gaps, count: blocks.length } }
}

// ------------------------------------------------------------------ serialize

function escapeText(s: string, atLineStart: boolean): string {
  let out = s
    .replace(/\\(?=[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, '\\\\')
    .replace(/([*`[\]])/g, '\\$1')
    .replace(/==/g, '\\==')
    .replace(/~~/g, '\\~~')
    .replace(/(^|[^\p{L}\p{N}])_/gu, '$1\\_')
    .replace(/_(?=[^\p{L}\p{N}]|$)/gu, '\\_')
    .replace(/<(?=[a-zA-Z/!?])/g, '\\<')
    .replace(/(^|[\s(\[])#(?=[\p{L}\p{N}_-])/gu, '$1\\#')
  if (atLineStart) {
    out = out.replace(/^(\s*)([#>+-])(?=\s|$)/, '$1\\$2').replace(/^(\s*)(\d+|[a-z]|[ivxlcdm]+)([.)])(?=\s)/, '$1$2\\$3')
  }
  return out
}

const MARK_ORDER = ['link', 'bold', 'italic', 'strike', 'highlight', 'code']
const DELIM: Record<string, string> = { bold: '**', italic: '*', strike: '~~', highlight: '==' }

function labelOf(a: Record<string, any>, R: Resolver) {
  if (a.alias) return a.alias
  if (a.id) {
    const t = R.title(a.id)
    if (t !== null) return t
  }
  return a.label ?? a.raw ?? ''
}

function cleanLabel(s: string) {
  return s.replace(/[\[\]|\n]/g, '')
}

export function serializeInline(nodes: PMNode[] | undefined, R: Resolver = nullResolver): string {
  if (!nodes) return ''
  let out = ''
  let open: Mark[] = []
  let lineStart = true
  const markKey = (m: Mark) => (m.type === 'link' ? `link:${m.attrs?.href}` : m.type + (m.attrs?.u ? '_' : ''))
  const openStr = (m: Mark) => (m.type === 'link' ? (m.attrs?.auto ? '<' : '[') : m.type === 'code' ? '`' : m.attrs?.u && (m.type === 'italic' || m.type === 'bold') ? (m.type === 'bold' ? '__' : '_') : DELIM[m.type] ?? '')
  const closeStr = (m: Mark) =>
    m.type === 'link'
      ? m.attrs?.auto
        ? '>'
        : `](${m.attrs?.href}${m.attrs?.title ? ` "${m.attrs.title}"` : ''})`
      : m.type === 'code'
        ? '`'
        : m.attrs?.u && (m.type === 'italic' || m.type === 'bold')
          ? m.type === 'bold'
            ? '__'
            : '_'
          : DELIM[m.type] ?? ''
  for (const n of nodes) {
    const marks = [...(n.marks ?? [])].sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type))
    // close marks not in this node
    let keep = 0
    while (keep < open.length && keep < marks.length && markKey(open[keep]) === markKey(marks[keep])) keep++
    for (let k = open.length - 1; k >= keep; k--) out += closeStr(open[k])
    open = open.slice(0, keep)
    for (let k = keep; k < marks.length; k++) {
      out += openStr(marks[k])
      open.push(marks[k])
    }
    const inCode = open.some((m) => m.type === 'code')
    const inAuto = open.some((m) => m.type === 'link' && m.attrs?.auto)
    switch (n.type) {
      case 'text': {
        const txt = n.text ?? ''
        if (inCode || inAuto) out += txt
        else out += escapeText(txt, lineStart)
        lineStart = false
        break
      }
      case 'hardBreak':
        out += '\n'
        lineStart = true
        continue
      case 'wikiLink': {
        const a = n.attrs ?? {}
        out += a.id ? `[[${a.id}|${cleanLabel(labelOf(a, R))}]]` : `[[${cleanLabel(a.raw ?? a.label ?? '')}]]`
        break
      }
      case 'inlineEmbed': {
        const a = n.attrs ?? {}
        out += a.id ? `![[${a.id}|${cleanLabel(labelOf(a, R))}]]` : `![[${cleanLabel(a.raw ?? a.label ?? '')}]]`
        break
      }
      case 'inlineAttachment':
        out += `![[${n.attrs?.path}]]`
        break
      case 'tag':
        out += `#${n.attrs?.name}`
        break
    }
    lineStart = false
  }
  for (let k = open.length - 1; k >= 0; k--) out += closeStr(open[k])
  return out
}

/**
 * Where an item's nested content starts: one tab deeper, as Obsidian writes it. A tab reaches
 * column 4, past the text of markers up to three characters ("-", "1.", "10."); after a longer
 * marker the content is indented with spaces to where the item text starts (CommonMark).
 */
export function childIndent(ind: string, marker: string): string {
  return ind + (marker.length <= 3 ? '\t' : ' '.repeat(marker.length + 1))
}

/**
 * Lists are written as CommonMark, which Obsidian and other Markdown apps read: bullets and
 * numbers only (letters and roman numerals are how nested numbered lists are shown, not written),
 * nested levels indented with tabs.
 */
function serializeList(node: PMNode, ind: string, R: Resolver): string {
  const lines: string[] = []
  const delim = node.attrs?.delim === ')' ? ')' : '.'
  let k = Math.max(1, node.attrs?.start ?? 1)
  for (const item of node.content ?? []) {
    const [first, ...rest] = item.content ?? []
    let marker: string
    if (node.type === 'taskList') marker = `- [${item.attrs?.checked ? 'x' : ' '}]`
    else if (node.type === 'bulletList') marker = node.attrs?.marker && /^[-*+]$/.test(node.attrs.marker) ? node.attrs.marker : '-'
    else marker = String(k) + delim
    k++
    const sub = childIndent(ind, node.type === 'taskList' ? '-' : marker)
    let text = first && first.type === 'paragraph' ? serializeInline(first.content, R) : ''
    text = text.replace(/\n/g, '\n' + sub)
    lines.push(text ? `${ind}${marker} ${text}` : `${ind}${marker}`)
    const extraNodes = first && first.type !== 'paragraph' ? [first, ...rest] : rest
    for (const c of extraNodes) {
      if (c.type === 'bulletList' || c.type === 'orderedList' || c.type === 'taskList') lines.push(serializeList(c, sub, R))
      else if (c.type === 'paragraph') lines.push(sub + serializeInline(c.content, R).replace(/\n/g, '\n' + sub))
      else lines.push(serializeBlock(c, R).split('\n').map((l) => sub + l).join('\n'))
    }
  }
  return lines.join('\n')
}

function cellText(c: PMNode, R: Resolver) {
  return (c.content ?? [])
    .map((p) => serializeInline(p.content, R))
    .join(' ')
    .replace(/\n/g, ' ')
    .replace(/\|/g, '\\|')
}

export function serializeBlock(node: PMNode, R: Resolver = nullResolver): string {
  const a = node.attrs ?? {}
  switch (node.type) {
    case 'paragraph':
      return serializeInline(node.content, R)
    case 'heading':
      return '#'.repeat(a.level ?? 1) + ' ' + serializeInline(node.content, R).replace(/\n/g, ' ')
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return serializeList(node, '', R)
    case 'blockquote':
      return (node.content ?? [])
        .map((c) => serializeBlock(c, R))
        .join('\n\n')
        .split('\n')
        .map((l) => (l ? '> ' + l : '>'))
        .join('\n')
    case 'codeBlock': {
      const text = (node.content ?? []).map((t) => t.text ?? '').join('')
      let fence = a.fence && /^(`{3,}|~{3,})$/.test(a.fence) ? a.fence : '```'
      while (text.includes(fence)) fence += fence[0]
      return `${fence}${a.language ?? ''}\n${text}\n${fence}`
    }
    case 'horizontalRule':
      return a.src && RE_HR.test(a.src) ? a.src : '---'
    case 'table': {
      const rows = node.content ?? []
      if (!rows.length) return ''
      const head = rows[0].content ?? []
      const al = head.map((c) => c.attrs?.align)
      const line = (r: PMNode) => '| ' + (r.content ?? []).map((c) => cellText(c, R)).join(' | ') + ' |'
      const sep = '| ' + al.map((x) => (x === 'center' ? ':---:' : x === 'right' ? '---:' : x === 'left' ? ':---' : '---')).join(' | ') + ' |'
      return [line(rows[0]), sep, ...rows.slice(1).map(line)].join('\n')
    }
    case 'embedBlock': {
      const label = a.id ? R.title(a.id) ?? a.label : a.label
      return label !== null && label !== undefined ? `![[${a.id}|${cleanLabel(label)}]]` : `![[${a.id}]]`
    }
    case 'attachment':
      return `![[${a.path}]]`
    case 'rawBlock':
      return (node.content ?? []).map((t) => t.text ?? '').join('')
    default:
      return serializeInline(node.content, R)
  }
}

/** Serializes the editor document back to markdown, keeping untouched source. */
export function serializeMarkdown(doc: PMNode, meta: MdMeta | null, R: Resolver = nullResolver): string {
  // Markdown has no empty paragraphs: they are editor artefacts and not written
  const blocks = (doc.content ?? []).filter((b) => !(b.type === 'paragraph' && !b.content?.length) && !(b.type === 'rawBlock' && !b.content?.length))
  const parts: string[] = []
  const meta_ = meta ?? { lead: '', trail: '\n', gaps: [], count: 0 }
  blocks.forEach((b, k) => {
    const a = b.attrs ?? {}
    const cur = serializeBlock(b, R)
    const canon = typeof a.mdi === 'number' && meta_.canon ? meta_.canon[a.mdi] : a.canon
    const unchanged = typeof a.md === 'string' && canon === cur
    if (k === 0) {
      if (a.mdi === 0) parts.push(meta_.lead)
    } else {
      const prev = blocks[k - 1].attrs ?? {}
      if (typeof prev.mdi === 'number' && typeof a.mdi === 'number' && a.mdi === prev.mdi + 1 && meta_.gaps[prev.mdi] !== undefined) parts.push(meta_.gaps[prev.mdi])
      else parts.push('\n\n')
    }
    parts.push(unchanged ? a.md : cur)
  })
  if (!blocks.length) return ''
  const last = blocks[blocks.length - 1].attrs ?? {}
  const origLast = typeof last.mdi === 'number' && last.mdi === meta_.count - 1 && meta
  parts.push(origLast ? meta_.trail : meta_.trail.trim() === '' && meta_.trail.length ? meta_.trail : '\n')
  return parts.join('')
}
