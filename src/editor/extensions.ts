// TipTap schema for Mind Bank pages. Node and mark names match the JSON
// produced by markdown.ts, so the parser output loads directly.
import { Extension, Node, InputRule, mergeAttributes, type Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { Highlight } from '@tiptap/extension-highlight'
import { TaskList, TaskItem, OrderedList } from '@tiptap/extension-list'
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table'
import { Placeholder } from '@tiptap/extensions'
import { ReactNodeViewRenderer } from '@tiptap/react'
import type { NodeView, EditorView } from '@tiptap/pm/view'
import { RuleSnap } from './rules'
import { Plugin, TextSelection, NodeSelection, Selection } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'
import { sinkListItem as pmSink, liftListItem as pmLift } from '@tiptap/pm/schema-list'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import { getState, subscribe } from '../state/store'
import { G } from '../state/graph'
import { translate } from '../i18n'
import { SubBlockView, AttachmentView } from './nodeviews'

export interface EdHooks {
  /** `[[` or `![[` typed: open the page picker and insert the result. */
  onPick(kind: 'link' | 'inline', editor: Editor): void
  /** link, tag or inline subpage clicked */
  onNavigate(kind: 'page' | 'tag' | 'missing', value: string, el: HTMLElement, pos: number | null): void
  onWebLink(editor: Editor): void
  onEscape(): void
}

const TOP_BLOCKS = ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'blockquote', 'codeBlock', 'horizontalRule', 'table', 'embedBlock', 'attachment', 'rawBlock']

/** Source-preservation attributes (see markdown.ts). Never rendered and not copied on split. */
const MdAttrs = Extension.create({
  name: 'mdAttrs',
  addGlobalAttributes() {
    return [
      {
        types: TOP_BLOCKS,
        attributes: {
          md: { default: null, rendered: false, keepOnSplit: false },
          mdi: { default: null, rendered: false, keepOnSplit: false },
          canon: { default: null, rendered: false, keepOnSplit: false },
        },
      },
      { types: ['bulletList'], attributes: { marker: { default: '-', rendered: false } } },
      { types: ['codeBlock'], attributes: { fence: { default: '```', rendered: false } } },
      { types: ['horizontalRule'], attributes: { src: { default: '---', rendered: false } } },
      {
        types: ['tableCell', 'tableHeader'],
        attributes: {
          align: {
            default: null,
            parseHTML: (el) => (el as HTMLElement).style.textAlign || null,
            renderHTML: (a) => (a.align ? { style: `text-align:${a.align}` } : {}),
          },
        },
      },
      { types: ['bold', 'italic'], attributes: { u: { default: null, rendered: false } } },
      { types: ['link'], attributes: { auto: { default: null, rendered: false } } },
    ]
  },
})

/** Numbered lists: typing "1. " starts one. Nested numbered lists are shown with letters and roman numerals (app.css). */
const MkOrderedList = OrderedList.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      delim: { default: '.', rendered: false },
    }
  },
  addInputRules() {
    return [
      new InputRule({
        find: /^(\d+)\.\s$/,
        handler: ({ state, range, match }) => {
          const tr = state.tr.delete(range.from, range.to)
          const r = tr.doc.resolve(range.from).blockRange()
          if (!r) return
          tr.wrap(r, [{ type: this.type, attrs: { start: parseInt(match[1], 10) || 1 } }, { type: state.schema.nodes.listItem }])
        },
      }),
    ]
  },
})

/** Joins the list of the selection's first item to the list just before it, when the item is that list's first one. */
export function joinPrevList(ed: Editor, item: string): boolean {
  const { $from } = ed.state.selection
  for (let d = $from.depth; d > 1; d--) {
    if ($from.node(d).type.name !== item) continue
    const ld = d - 1
    if ($from.index(ld) !== 0) return false
    const at = $from.before(ld)
    const prev = ed.state.doc.resolve(at).nodeBefore
    const list = $from.node(ld)
    if (!prev || prev.type !== list.type) return false
    return ed.commands.command(({ tr }) => {
      tr.join(at)
      return true
    })
  }
  return false
}

const listItemAt = (ed: Editor) => (ed.isActive('taskItem') ? 'taskItem' : ed.isActive('listItem') ? 'listItem' : null)

const ITEMS = new Set(['listItem', 'taskItem'])

/**
 * Indents (dir 1) or outdents (dir -1) every list item whose text is in a selection over several
 * items, each one level, with its subitems. An item whose parent item is selected moves along
 * with it. `null` when the selection covers fewer than two items.
 */
function moveSelectedItems(ed: Editor, dir: 1 | -1): boolean | null {
  const state = ed.state
  const sel = state.selection
  if (sel.empty) return null
  const items: { pos: number; node: PMNode }[] = []
  state.doc.nodesBetween(sel.from, sel.to, (node, pos) => {
    if (!ITEMS.has(node.type.name) || !node.firstChild) return
    const textFrom = pos + 2
    const textTo = pos + 1 + node.firstChild.nodeSize
    if (textTo >= sel.from && textFrom <= sel.to) items.push({ pos, node })
  })
  if (items.length < 2) return null
  // the outermost selected items, in groups of consecutive items of one list
  const top = items.filter((it) => !items.some((o) => o !== it && o.pos < it.pos && it.pos < o.pos + o.node.nodeSize))
  const groups: (typeof top)[] = []
  for (const it of top) {
    const g = groups[groups.length - 1]
    const last = g?.[g.length - 1]
    if (last && last.pos + last.node.nodeSize === it.pos && last.node.type === it.node.type) g.push(it)
    else groups.push([it])
  }
  // from the end, so the positions of the earlier groups stay valid
  let cur: EditorState = state
  const done: Transaction[] = []
  for (const g of groups.reverse()) {
    const a = g[0]
    const b = g[g.length - 1]
    const s = cur.apply(cur.tr.setSelection(TextSelection.create(cur.doc, a.pos + 2, b.pos + b.node.firstChild!.nodeSize)))
    const cmd = (dir === 1 ? pmSink : pmLift)(a.node.type)
    cmd(s, (tr) => {
      done.push(tr)
      cur = s.apply(tr)
    })
  }
  if (!done.length) return true
  const tr = state.tr
  for (const t of done) for (const step of t.steps) tr.step(step)
  tr.setSelection(TextSelection.between(tr.doc.resolve(tr.mapping.map(sel.from)), tr.doc.resolve(tr.mapping.map(sel.to))))
  ed.view.dispatch(tr.scrollIntoView())
  return true
}

/**
 * Indents the text at the cursor (Tab, ⇥). Several selected list items all move one level deeper. A list item moves one level deeper. Plain text, which
 * Markdown cannot indent as such, becomes a bullet: under the item above when a list is right
 * above it, otherwise a list of its own. In a code block a tab character is typed.
 */
export function indent(ed: Editor): boolean {
  if (ed.isActive('codeBlock')) return ed.commands.insertContent('\t')
  const many = moveSelectedItems(ed, 1)
  if (many !== null) return many
  let item = listItemAt(ed)
  if (!item) {
    if (!ed.isActive('paragraph')) return true
    if (!ed.chain().focus().toggleBulletList().run()) return true
    item = 'listItem'
  }
  // the first item of a list right after another list: join the two lists, then indent under the last item of the list above
  if (!ed.commands.sinkListItem(item) && joinPrevList(ed, item)) ed.commands.sinkListItem(item)
  return true
}

/** Moves a list item, or all selected ones, one level out (Shift+Tab, ⇤); out of the outermost level it becomes plain text. */
export function outdent(ed: Editor): boolean {
  const many = moveSelectedItems(ed, -1)
  if (many !== null) return many
  const item = listItemAt(ed)
  if (item) ed.commands.liftListItem(item)
  return true
}

/**
 * Tab and Shift+Tab indent and outdent while editing, so they no longer move the focus to the
 * buttons after the page (Esc ends editing, after which Tab moves on as usual). In a table they
 * move between the cells.
 */
const ListIndent = Extension.create({
  name: 'listIndent',
  priority: 200,
  addKeyboardShortcuts() {
    // Backspace on an empty bullet removes just that bullet and continues at the end of the line above
    // (by default it would move the bullet outwards, taking the bullets after it along)
    const dropEmpty = (ed: Editor) => {
      const item = listItemAt(ed)
      const sel = ed.state.selection
      if (!item || !sel.empty) return false
      const $f = sel.$from
      if ($f.depth < 3 || $f.parent.content.size || !$f.parent.isTextblock) return false
      const li = $f.node($f.depth - 1)
      if (li.type.name !== item || li.childCount !== 1) return false
      const list = $f.node($f.depth - 2)
      const only = list.childCount === 1
      const from = only ? $f.before($f.depth - 2) : $f.before($f.depth - 1)
      const to = only ? $f.after($f.depth - 2) : $f.after($f.depth - 1)
      const prev = Selection.findFrom(ed.state.doc.resolve(from), -1, true)
      if (!prev) return false
      return ed.commands.command(({ tr }) => {
        tr.delete(from, to)
        tr.setSelection(TextSelection.create(tr.doc, prev.head))
        return true
      })
    }
    return {
      Backspace: ({ editor }) => dropEmpty(editor),
      Tab: ({ editor }) => !editor.isActive('table') && indent(editor),
      'Shift-Tab': ({ editor }) => !editor.isActive('table') && outdent(editor),
    }
  },
})

/** Makes the block at the cursor a bulleted or numbered list, or changes the innermost list it is in. */
export function setListType(ed: Editor, lt: 'b' | 'n') {
  const { $from } = ed.state.selection
  let inner: string | null = null
  for (let d = $from.depth; d > 0 && !inner; d--) {
    const n = $from.node(d).type.name
    if (n === 'orderedList' || n === 'bulletList' || n === 'taskList') inner = n
  }
  if (inner === (lt === 'b' ? 'bulletList' : 'orderedList')) return
  if (lt === 'b') ed.chain().focus().toggleBulletList().run()
  else ed.chain().focus().toggleOrderedList().run()
}

// ---------------------------------------------------------------- inline atoms

function g() {
  const s = getState()
  return new G(s.graph, s.theme)
}

/** A light DOM node view that follows the page graph (titles, colours, missing pages). */
function liveView(node: PMNode, render: (el: HTMLElement, n: PMNode) => void, tag = 'a'): NodeView & { el: HTMLElement } {
  const el = document.createElement(tag)
  let cur = node
  let lastVer = -1
  const upd = () => {
    const v = getState().graphVer
    if (v === lastVer) return
    lastVer = v
    render(el, cur)
  }
  upd()
  const unsub = subscribe(upd)
  return {
    el,
    dom: el,
    update(n: PMNode) {
      if (n.type !== cur.type) return false
      cur = n
      lastVer = -1
      upd()
      return true
    },
    destroy() {
      unsub()
    },
    ignoreMutation: () => true,
  }
}

function titleOf(id: string | null, label: string | null, raw: string | null) {
  const gr = g()
  if (id && gr.has(id)) return gr.title(id)
  return label ?? raw ?? id ?? ''
}

export const WikiLink = Node.create<{ hooks: () => EdHooks | null }>({
  name: 'wikiLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions() {
    return { hooks: () => null }
  },
  addAttributes() {
    return { id: { default: null }, label: { default: null }, raw: { default: null }, alias: { default: null } }
  },
  parseHTML() {
    return [{ tag: 'a[data-wl]', getAttrs: (el) => ({ id: (el as HTMLElement).getAttribute('data-wl') || null, label: (el as HTMLElement).textContent, alias: (el as HTMLElement).getAttribute('data-alias') || null }) }]
  },
  renderHTML({ node, HTMLAttributes }) {
    return ['a', mergeAttributes(HTMLAttributes, { 'data-wl': node.attrs.id ?? '', 'data-alias': node.attrs.alias ?? undefined, class: 'wl' }), node.attrs.alias || titleOf(node.attrs.id, node.attrs.label, node.attrs.raw)]
  },
  renderText({ node }) {
    return node.attrs.alias || titleOf(node.attrs.id, node.attrs.label, node.attrs.raw)
  },
  addNodeView() {
    return ({ node, getPos }) => {
      const v = liveView(node, (el, n) => {
        const id = n.attrs.id as string | null
        const known = !!id && g().has(id)
        el.className = 'wl' + (known ? '' : ' miss')
        el.textContent = n.attrs.alias || titleOf(id, n.attrs.label, n.attrs.raw)
        el.setAttribute('href', '#')
        el.setAttribute('data-wl', id ?? '')
        if (known) el.setAttribute('data-nav', id!)
        else el.removeAttribute('data-nav')
        // a link with its own text tells which page it goes to
        el.title = known ? (n.attrs.alias ? g().title(id!) : '') : translate(getState().lang, 'pages.missingLink')
      })
      v.el.addEventListener('click', (e) => {
        e.preventDefault()
        const ed = this.editor
        if (ed.isEditable && getState().narrow && !(e.ctrlKey || e.metaKey)) return
        e.stopPropagation()
        const n = ed.state.doc.nodeAt(typeof getPos === 'function' ? getPos() ?? 0 : 0)
        const id = n?.attrs.id as string | null
        const hooks = this.options.hooks()
        if (!hooks) return
        if (id && g().has(id)) hooks.onNavigate('page', id, v.el, null)
        else hooks.onNavigate('missing', n?.attrs.label ?? n?.attrs.raw ?? id ?? '', v.el, typeof getPos === 'function' ? getPos() ?? null : null)
      })
      return v
    }
  },
})

export const InlineEmbed = Node.create<{ hooks: () => EdHooks | null }>({
  name: 'inlineEmbed',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions() {
    return { hooks: () => null }
  },
  addAttributes() {
    return { id: { default: null }, label: { default: null }, raw: { default: null } }
  },
  parseHTML() {
    return [{ tag: 'a[data-ie]', getAttrs: (el) => ({ id: (el as HTMLElement).getAttribute('data-ie') || null, label: (el as HTMLElement).textContent }) }]
  },
  renderHTML({ node }) {
    return ['a', { 'data-ie': node.attrs.id ?? '', class: 'ich' }, titleOf(node.attrs.id, node.attrs.label, node.attrs.raw)]
  },
  renderText({ node }) {
    return titleOf(node.attrs.id, node.attrs.label, node.attrs.raw)
  },
  addNodeView() {
    return ({ node, getPos }) => {
      const v = liveView(node, (el, n) => {
        const id = n.attrs.id as string | null
        const gr = g()
        el.className = 'ich'
        el.textContent = titleOf(id, n.attrs.label, n.attrs.raw)
        el.setAttribute('href', '#')
        if (id && gr.has(id)) {
          el.style.setProperty('--bc', gr.color(id))
          el.setAttribute('data-nav', id)
        }
      })
      v.el.addEventListener('click', (e) => {
        e.preventDefault()
        const ed = this.editor
        if (ed.isEditable && getState().narrow && !(e.ctrlKey || e.metaKey)) return
        e.stopPropagation()
        const n = ed.state.doc.nodeAt(typeof getPos === 'function' ? getPos() ?? 0 : 0)
        const id = n?.attrs.id as string | null
        const hooks = this.options.hooks()
        if (id && g().has(id)) hooks?.onNavigate('page', id, v.el, null)
        else hooks?.onNavigate('missing', n?.attrs.label ?? n?.attrs.raw ?? '', v.el, typeof getPos === 'function' ? getPos() ?? null : null)
      })
      return v
    }
  },
})

export const Tag = Node.create<{ hooks: () => EdHooks | null }>({
  name: 'tag',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions() {
    return { hooks: () => null }
  },
  addAttributes() {
    return { name: { default: '' } }
  },
  parseHTML() {
    return [{ tag: 'a[data-tag]', getAttrs: (el) => ({ name: (el as HTMLElement).getAttribute('data-tag') }) }]
  },
  renderHTML({ node }) {
    return ['a', { 'data-tag': node.attrs.name, class: 'tgl', href: '#' }, '#' + node.attrs.name]
  },
  renderText({ node }) {
    return '#' + node.attrs.name
  },
  addNodeView() {
    return ({ node }) => {
      const el = document.createElement('a')
      el.className = 'tgl'
      el.href = '#'
      el.textContent = '#' + node.attrs.name
      el.addEventListener('click', (e) => {
        e.preventDefault()
        if (this.editor.isEditable && getState().narrow && !(e.ctrlKey || e.metaKey)) return
        e.stopPropagation()
        this.options.hooks()?.onNavigate('tag', node.attrs.name, el, null)
      })
      return { dom: el, ignoreMutation: () => true }
    }
  },
  addInputRules() {
    return [
      new InputRule({
        find: /(?:^|[\s(\[])#([\p{L}\p{N}_-]*\p{L}[\p{L}\p{N}_-]*)\s$/u,
        handler: ({ state, range, match }) => {
          const name = match[1].replace(/[-_]+$/, '')
          const lead = match[0].startsWith('#') ? 0 : 1
          const trail = match[0].length - lead - 1 - match[1].length
          const from = range.from + lead
          state.tr.replaceWith(from, range.to, [this.type.create({ name }), state.schema.text(match[1].slice(name.length) + match[0].slice(match[0].length - trail))])
        },
      }),
    ]
  },
})

export const InlineAttachment = Node.create({
  name: 'inlineAttachment',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes() {
    return { path: { default: '' } }
  },
  parseHTML() {
    return [{ tag: 'span[data-att]', getAttrs: (el) => ({ path: (el as HTMLElement).getAttribute('data-att') }) }]
  },
  renderHTML({ node }) {
    return ['span', { 'data-att': node.attrs.path, class: 'chip' }, '📎 ' + String(node.attrs.path).split('/').pop()]
  },
})

// ---------------------------------------------------------------- blocks

export const EmbedBlock = Node.create({
  name: 'embedBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return { id: { default: null }, label: { default: null } }
  },
  parseHTML() {
    return [{ tag: 'div[data-embed]', getAttrs: (el) => ({ id: (el as HTMLElement).getAttribute('data-embed') }) }]
  },
  renderHTML({ node }) {
    return ['div', { 'data-embed': node.attrs.id }, titleOf(node.attrs.id, node.attrs.label, null)]
  },
  addNodeView() {
    return ReactNodeViewRenderer(SubBlockView, { stopEvent: () => true, ignoreMutation: () => true })
  },
})

export const Attachment = Node.create({
  name: 'attachment',
  group: 'block',
  atom: true,
  selectable: true,
  addAttributes() {
    return { path: { default: '' } }
  },
  parseHTML() {
    return [{ tag: 'div[data-attachment]', getAttrs: (el) => ({ path: (el as HTMLElement).getAttribute('data-attachment') }) }]
  },
  renderHTML({ node }) {
    return ['div', { 'data-attachment': node.attrs.path }]
  },
  addNodeView() {
    return ReactNodeViewRenderer(AttachmentView, { stopEvent: ({ event }) => event.type !== 'mousedown' || !(event.target as HTMLElement).closest?.('.blk-sel'), ignoreMutation: () => true })
  },
})

/** Markdown the editor does not model, kept and edited as plain source text. */
export const RawBlock = Node.create({
  name: 'rawBlock',
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  parseHTML() {
    return [{ tag: 'pre.raw-block', preserveWhitespace: 'full' }]
  },
  renderHTML() {
    return ['pre', { class: 'raw-block' }, 0]
  },
})

/** Shortcuts from the spec table that TipTap does not bind by default. */
const Shortcuts = Extension.create<{ hooks: () => EdHooks | null }>({
  name: 'mkShortcuts',
  addOptions() {
    return { hooks: () => null }
  },
  addKeyboardShortcuts() {
    const h = (level: 1 | 2 | 3 | 4 | 5 | 6) => () => this.editor.chain().focus().toggleHeading({ level }).run()
    return {
      'Mod-1': h(1),
      'Mod-2': h(2),
      'Mod-3': h(3),
      'Mod-4': h(4),
      'Mod-5': h(5),
      'Mod-6': h(6),
      'Mod-0': () => this.editor.chain().focus().setParagraph().run(),
      'Mod-Shift-x': () => this.editor.chain().focus().toggleStrike().run(),
      'Mod-Shift-h': () => this.editor.chain().focus().toggleHighlight().run(),
      'Mod-e': () => this.editor.chain().focus().toggleCode().run(),
      'Mod-Shift-e': () => this.editor.chain().focus().toggleCodeBlock().run(),
      'Mod-Shift-.': () => this.editor.chain().focus().toggleBlockquote().run(),
      'Mod-Shift-t': () => this.editor.chain().focus().toggleTaskList().run(),
      'Mod-k': () => {
        this.options.hooks()?.onWebLink(this.editor)
        return true
      },
      Escape: () => {
        this.options.hooks()?.onEscape()
        return true
      },
    }
  },
  addInputRules() {
    return [
      new InputRule({
        find: /!\[\[$/,
        handler: ({ state, range }) => {
          state.tr.delete(range.from, range.to)
          setTimeout(() => this.options.hooks()?.onPick('inline', this.editor), 0)
        },
      }),
      new InputRule({
        find: /(?:^|[^!])\[\[$/,
        handler: ({ state, range, match }) => {
          state.tr.delete(range.from + (match[0].length - 2), range.to)
          setTimeout(() => this.options.hooks()?.onPick('link', this.editor), 0)
        },
      }),
    ]
  },
})

// ---------------------------------------------------------------- writing between blocks

/**
 * Two subpages (or a subpage and a list, image …) next to each other have no
 * line between them where the cursor could go. A click in the gap between
 * such blocks makes an empty paragraph there and puts the cursor in it; the
 * pointer shows a text cursor over such a gap. Enter on a selected subpage
 * starts a line below it. (Empty paragraphs are not written to the file.)
 */
function gapAt(view: EditorView, x: number, y: number): number | null {
  const doc = view.state.doc
  const para = view.state.schema.nodes.paragraph
  let found: number | null = null
  const rect = (p: number) => {
    const el = view.nodeDOM(p) as HTMLElement | null
    return el && el.nodeType === 1 ? el.getBoundingClientRect() : null
  }
  const ok = (p: number) => {
    const $p = doc.resolve(p)
    return $p.parent.canReplaceWith($p.index(), $p.index(), para)
  }
  const visit = (node: PMNode, start: number) => {
    let prev: { n: PMNode; p: number; r: DOMRect | null } | null = null
    node.forEach((n, off) => {
      if (found !== null || !n.isBlock) return
      const p = start + off
      const r = rect(p)
      if (r && x >= r.left - 8 && x <= r.right + 8) {
        const pv = prev as { n: PMNode; p: number; r: DOMRect | null } | null
        if (pv && pv.r && (pv.n.isAtom || n.isAtom)) {
          if (y >= pv.r.bottom - 6 && y <= r.top + 6 && r.top - pv.r.bottom < 48 && ok(p)) found = p
        } else if (!pv && n.isAtom && y >= r.top - 10 && y <= r.top + 6 && ok(p)) found = p
        // look inside lists, quotes … that contain the point
        if (found === null && !n.isAtom && !n.isTextblock && y >= r.top - 6 && y <= r.bottom + 6) visit(n, p + 1)
      }
      prev = { n, p, r }
    })
  }
  visit(doc, 0)
  return found
}

/** The editable editor of an open subpage block (its own, not a deeper one). */
function innerEditor(dom: unknown): HTMLElement | null {
  const el = (dom as HTMLElement | null)?.querySelector?.('.ProseMirror') as HTMLElement | null
  return el && el.isContentEditable && (el as any).editor ? el : null
}

/**
 * Up/down arrows across subpage blocks. Without this the arrows select the whole subpage block, which hides the
 * caret (it looks as if the cursor disappeared). Instead: arrowing onto an open subpage goes into its text, and
 * arrowing past the first/last line of a subpage goes back to the page around it.
 */
function arrowAcross(view: EditorView, down: boolean): boolean {
  const s = view.state.selection
  const doc = view.state.doc
  let p: number
  if (s instanceof TextSelection) {
    if (!s.empty || !view.endOfTextblock(down ? 'down' : 'up')) return false
    p = down ? s.$head.after(s.$head.depth) : s.$head.before(s.$head.depth)
  } else if (s instanceof NodeSelection) {
    if (!s.node.isBlock) return false
    p = down ? s.to : s.from
  } else if (s.empty) {
    p = s.head // gap cursor between two blocks
  } else return false
  // the block next to this line, leaving lists and quotes as needed
  let $p = doc.resolve(p)
  while ((down ? !$p.nodeAfter : !$p.nodeBefore) && $p.depth > 0) {
    p = down ? $p.after() : $p.before()
    $p = doc.resolve(p)
  }
  const next = down ? $p.nodeAfter : $p.nodeBefore
  if (next) {
    if (!next.isAtom) return false
    const inner = innerEditor(view.nodeDOM(down ? p : p - next.nodeSize))
    if (!inner) return false
    // leave no selected block behind in this editor (its outline would stay on)
    if (!(s instanceof TextSelection)) view.dispatch(view.state.tr.setSelection(Selection.near(doc.resolve(p), down ? -1 : 1)))
    ;(inner as any).editor.commands.focus(down ? 'start' : 'end')
    return true
  }
  // first/last line of a subpage's own text: continue in the page around it
  const outerDom = view.dom.parentElement?.closest('.ProseMirror') as HTMLElement | null
  const outer = (outerDom as any)?.editor?.view as EditorView | undefined
  if (!outer || !outer.editable) return false
  let at = -1
  outer.state.doc.descendants((n, pos) => {
    if (at >= 0) return false
    if (n.isAtom && (outer.nodeDOM(pos) as HTMLElement | null)?.contains(view.dom)) at = pos
  })
  if (at < 0) return false
  const node = outer.state.doc.nodeAt(at)!
  const target = down ? at + node.nodeSize : at
  const $t = outer.state.doc.resolve(target)
  const nb = down ? $t.nodeAfter : $t.nodeBefore
  // the neighbour is another open subpage: straight into its text
  if (nb?.isAtom) {
    const inner = innerEditor(outer.nodeDOM(down ? target : target - nb.nodeSize))
    if (inner) {
      ;(inner as any).editor.commands.focus(down ? 'start' : 'end')
      return true
    }
  }
  const sel = Selection.findFrom($t, down ? 1 : -1, true) ?? Selection.near($t, down ? 1 : -1)
  outer.focus()
  outer.dispatch(outer.state.tr.setSelection(sel).scrollIntoView())
  return true
}

/**
 * Lists that end up next to each other while editing (e.g. the paragraph between them was deleted) become one
 * list: in the file, bullets on consecutive lines are one list. Lists read from the file as separate (a blank
 * line between them) stay separate: only lists that something between them separated before the edit are joined.
 */
const ListJoin = Extension.create({
  name: 'listJoin',
  addProseMirrorPlugins() {
    const LISTS = new Set(['bulletList', 'orderedList', 'taskList'])
    return [
      new Plugin({
        appendTransaction(trs, _old, state) {
          const edits = trs.filter((tr) => tr.docChanged && !tr.getMeta('preventUpdate') && tr.getMeta('addToHistory') !== false)
          if (!edits.length) return null
          // join only lists that were not next to each other before this edit (something between them was removed)
          const m = new Mapping()
          for (const tr of trs) m.appendMapping(tr.mapping)
          const back = m.invert()
          const oldDoc = trs[0].before
          const joins: number[] = []
          state.doc.descendants((n, pos, parent, index) => {
            if (!parent || index === 0 || !LISTS.has(n.type.name)) return
            const prev = parent.child(index - 1)
            if (prev.type !== n.type) return
            const r = back.mapResult(pos, 1)
            if (r.pos > oldDoc.content.size) return
            const $o = oldDoc.resolve(r.pos)
            const before = $o.nodeBefore
            if (before && before.type === n.type && $o.nodeAfter?.type === n.type) return
            joins.push(pos)
          })
          if (!joins.length) return null
          const tr = state.tr
          // from the end, so the earlier positions stay valid
          for (const pos of joins.reverse()) tr.join(pos)
          return tr
        },
      }),
    ]
  },
})

const GapWrite = Extension.create({
  name: 'gapWrite',
  priority: 1000,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        view(view) {
          const mine = (t: EventTarget | null) => (t as HTMLElement | null)?.closest?.('.ProseMirror') === view.dom
          const down = (e: MouseEvent) => {
            if (!view.editable || e.button !== 0 || !mine(e.target)) return
            const p = gapAt(view, e.clientX, e.clientY)
            if (p === null) return
            e.preventDefault()
            e.stopPropagation()
            const tr = view.state.tr.insert(p, view.state.schema.nodes.paragraph.create())
            tr.setSelection(TextSelection.create(tr.doc, p + 1))
            view.dispatch(tr.scrollIntoView())
            view.focus()
          }
          const over = (e: MouseEvent) => {
            const on = view.editable && mine(e.target) && gapAt(view, e.clientX, e.clientY) !== null
            view.dom.classList.toggle('gaphint', on)
          }
          view.dom.addEventListener('mousedown', down, true)
          view.dom.addEventListener('mousemove', over)
          return {
            destroy() {
              view.dom.removeEventListener('mousedown', down, true)
              view.dom.removeEventListener('mousemove', over)
            },
          }
        },
        props: {
          handleKeyDown(view, e) {
            if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) return arrowAcross(view, e.key === 'ArrowDown')
            const sel = view.state.selection
            if (!(sel instanceof NodeSelection) || !sel.node.isBlock) return false
            // Enter, or typing a letter, while a subpage/attachment block is selected (e.g. after arrowing onto it):
            // start a new line below it instead of replacing the block
            const typed = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing
            if (e.key !== 'Enter' && !typed) return false
            const p = sel.to
            const $p = view.state.doc.resolve(p)
            if (!$p.parent.canReplaceWith($p.index(), $p.index(), view.state.schema.nodes.paragraph)) return false
            const para = typed ? view.state.schema.nodes.paragraph.create(null, view.state.schema.text(e.key)) : view.state.schema.nodes.paragraph.create()
            const tr = view.state.tr.insert(p, para)
            tr.setSelection(TextSelection.create(tr.doc, p + 1 + (typed ? 1 : 0)))
            view.dispatch(tr.scrollIntoView())
            return true
          },
        },
      }),
    ]
  },
})

export function buildExtensions(hooks: () => EdHooks | null, placeholder: () => string) {
  return [
    StarterKit.configure({
      orderedList: false,
      underline: false,
      // desktop editing: an empty paragraph after a final image or subpage, so writing can go on below it
      // (empty paragraphs are not written to the file)
      trailingNode: {},
      link: { openOnClick: false, autolink: false, linkOnPaste: true, HTMLAttributes: { class: 'web', rel: 'noopener noreferrer', target: '_blank' } },
      heading: { levels: [1, 2, 3, 4, 5, 6] },
    }),
    MkOrderedList,
    Highlight,
    TaskList,
    TaskItem.configure({ nested: true }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    Placeholder.configure({ placeholder }),
    MdAttrs,
    ListIndent,
    Shortcuts.configure({ hooks }),
    WikiLink.configure({ hooks }),
    InlineEmbed.configure({ hooks }),
    Tag.configure({ hooks }),
    InlineAttachment,
    EmbedBlock,
    Attachment,
    RawBlock,
    GapWrite,
    ListJoin,
    RuleSnap,
  ]
}
