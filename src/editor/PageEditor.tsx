// One page's text: read mode by default, double-click to edit, autosave.
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useEditor, EditorContent } from '@tiptap/react'
import type { Editor } from '@tiptap/core'
import { Selection, TextSelection } from '@tiptap/pm/state'
import { Slice, Fragment } from '@tiptap/pm/model'
import { api, blobToBase64, type PageData } from '../api'
import { useStore, getState, setState, toast } from '../state/store'
import { G } from '../state/graph'
import { useT } from '../i18n'
import { open as openModal } from '../state/modals'
import { openFrom, reloadGraph, t as tt, createPage, updatePane, isEmptyPage } from '../state/actions'
import { buildExtensions, type EdHooks } from './extensions'
import { parseMarkdown, serializeMarkdown, serializeBlock, type MdMeta, type PMNode, type Resolver } from './markdown'
import { CtxMenu } from '../components/CtxMenu'
import { EdCtx, register, setActive, getActive, touch, type Entry, type EdActions } from './registry'

export function resolver(): Resolver {
  const s = getState()
  const g = new G(s.graph, s.theme)
  return { title: (id) => (g.has(id) ? g.title(id) : null), byTitle: (t) => g.byTitle(t) }
}

/** Removes source-tracking attributes (for pasted or generated content). */
export function stripMd(n: PMNode): PMNode {
  const out: PMNode = { ...n }
  if (n.attrs) {
    const { md, mdi, canon, ...rest } = n.attrs
    void md, mdi, canon
    out.attrs = rest
  }
  if (n.content) out.content = n.content.map(stripMd)
  return out
}

/** Links, subpages, tags and attachments of a document – the parts the page graph depends on. */
function signature(doc: PMNode): string {
  const acc: string[] = []
  const walk = (n: PMNode) => {
    if (n.type === 'wikiLink' || n.type === 'inlineEmbed' || n.type === 'embedBlock') acc.push(n.type[0] + (n.attrs?.id ?? n.attrs?.raw))
    else if (n.type === 'tag') acc.push('#' + n.attrs?.name)
    else if (n.type === 'attachment' || n.type === 'inlineAttachment') acc.push('@' + n.attrs?.path)
    n.content?.forEach(walk)
  }
  walk(doc)
  return acc.join('\u0000')
}

/** Converts parsed JSON into schema nodes; blocks the schema rejects stay as raw source. */
function toDoc(editor: Editor, doc: PMNode) {
  const nodes = (doc.content ?? []).map((b) => {
    try {
      const n = editor.schema.nodeFromJSON(b)
      n.check()
      return n
    } catch {
      const md = b.attrs?.md ?? serializeBlock(b)
      return editor.schema.nodeFromJSON({ type: 'rawBlock', attrs: { md: b.attrs?.md ?? null, mdi: b.attrs?.mdi ?? null }, content: md ? [{ type: 'text', text: md }] : undefined })
    }
  })
  return Fragment.fromArray(nodes.length ? nodes : [editor.schema.nodes.paragraph.create()])
}

function pickTitle(s: string) {
  const first = s.split('\n').find((l) => l.trim()) ?? ''
  return first.replace(/^#+\s*/, '').replace(/^[-*+]\s+|^\d+[.)]\s+/, '').trim()
}

export function PageEditor({ id, nested, onReady }: { id: string; nested?: boolean; onReady?: (e: Entry) => void }) {
  const ctx = useContext(EdCtx)
  const t = useT()
  const graphVer = useStore((s) => s.graphVer)
  const [data, setData] = useState<PageData | null>(null)
  const [editing, setEditing] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  /** where Esc puts the focus on the desktop: Tab then moves on to what comes after the text */
  const afterRef = useRef<HTMLSpanElement>(null)
  const st = useRef({ hash: '', saved: '', meta: null as MdMeta | null, timer: 0 as any, saving: null as Promise<void> | null, sig: '', loaded: false, dirty: false, editing: false })
  const hooksRef = useRef<EdHooks | null>(null)
  const entryRef = useRef<Entry | null>(null)

  const [selMenu, setSelMenu] = useState<{ x: number; y: number; from: number; to: number; inline: boolean; link?: boolean } | null>(null)
  const closeSelMenu = useCallback(() => setSelMenu(null), [])
  const editor = useEditor(
    {
      extensions: buildExtensions(
        () => hooksRef.current,
        () => (st.current.editing ? tt('pages.editHint') : tt('pages.emptyHint')),
      ),
      editable: false,
      immediatelyRender: true,
      // Markdown on paste is read by handlePaste below; TipTap's own paste rules
      // would also turn **x** into bold on Ctrl+Shift+V (plain text paste)
      enablePasteRules: false,
      shouldRerenderOnTransaction: false,
      editorProps: {
        attributes: { 'aria-label': id, spellcheck: 'true' },
        handleDOMEvents: {
          // right click on selected text: make it a link, a tag or a subpage
          // (with no selection the browser's own menu stays, e.g. for spelling suggestions)
          contextmenu: (view, e) => {
            if (!view.editable) return false
            // on a link: change its text (e.g. inflect the name to fit the sentence)
            const a = (e.target as HTMLElement).closest?.('a.wl')
            if (a && a.closest('.ProseMirror') === view.dom) {
              let at = -1
              view.state.doc.descendants((n, pos) => {
                if (at >= 0) return false
                if (n.type.name === 'wikiLink' && view.nodeDOM(pos) === a) at = pos
              })
              if (at < 0) return false
              e.preventDefault()
              setSelMenu({ x: e.clientX, y: e.clientY, from: at, to: at + 1, inline: false, link: true })
              return true
            }
            const s = view.state.selection
            if (s.empty || !(s instanceof TextSelection)) return false
            e.preventDefault()
            setSelMenu({ x: e.clientX, y: e.clientY, from: s.from, to: s.to, inline: s.$from.sameParent(s.$to) && s.$from.parent.isTextblock })
            return true
          },
        },
        clipboardTextSerializer: (slice) => {
          const json = { type: 'doc', content: (slice.content.toJSON() as PMNode[]) ?? [] }
          return serializeMarkdown(stripMd(json), null, resolver()).replace(/\n$/, '')
        },
        handlePaste: (view, ev) => {
          const cd = ev.clipboardData
          if (!cd) return false
          const files = Array.from(cd.files ?? [])
          if (files.length && files.every((f) => /^(image|audio|video)\//.test(f.type))) {
            ev.preventDefault()
            files.forEach((f) => insertFile(f))
            return true
          }
          // Ctrl+Shift+V: ProseMirror pastes plain text as such (no Markdown, no HTML)
          if ((view as any).input?.shiftKey) return false
          if (cd.types.includes('text/html') || !cd.types.includes('text/plain')) return false
          const text = cd.getData('text/plain')
          if (!/[\n#*_`\[\]>|=~]/.test(text)) return false
          const { doc } = parseMarkdown(text, resolver())
          const json = stripMd(doc)
          try {
            const frag = Fragment.fromArray((json.content ?? []).map((b) => view.state.schema.nodeFromJSON(b)))
            const single = frag.childCount === 1 && frag.firstChild!.type.name === 'paragraph'
            const slice = single ? new Slice(frag.firstChild!.content, 0, 0) : new Slice(frag, 1, 1)
            view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView())
            return true
          } catch {
            return false
          }
        },
        handleDrop: (_view, ev) => {
          const files = Array.from((ev as DragEvent).dataTransfer?.files ?? [])
          if (!files.length) return false
          ev.preventDefault()
          files.forEach((f) => insertFile(f))
          return true
        },
      },
      onUpdate: () => {
        if (!st.current.loaded) return
        st.current.dirty = true
        clearTimeout(st.current.timer)
        st.current.timer = setTimeout(() => flush(), 500)
      },
    },
    [id],
  )

  // ------------------------------------------------------------ load / reload
  const apply = (d: PageData) => {
    if (!editor || editor.isDestroyed) return
    const R = resolver()
    const { doc, meta } = parseMarkdown(d.body, R)
    const frag = toDoc(editor, doc)
    const tr = editor.state.tr.replaceWith(0, editor.state.doc.content.size, frag)
    tr.setMeta('addToHistory', false).setMeta('preventUpdate', true)
    const sel = editor.state.selection.from
    editor.view.dispatch(tr)
    // Keep the selection in text. A selected subpage block would hide the
    // selection (and caret) of every subpage editor inside this one.
    try {
      const d2 = editor.state.doc
      const $p = d2.resolve(Math.min(sel, d2.content.size))
      const ts = Selection.findFrom($p, 1, true) ?? Selection.findFrom($p, -1, true)
      if (ts) editor.view.dispatch(editor.state.tr.setSelection(ts).setMeta('addToHistory', false))
    } catch {
      /* selection is a convenience only */
    }
    const canon: (string | null)[] = []
    for (const b of (editor.getJSON().content ?? []) as PMNode[]) if (typeof b.attrs?.mdi === 'number') canon[b.attrs.mdi] = serializeBlock(b, R)
    meta.canon = canon
    st.current.meta = meta
    st.current.hash = d.hash
    st.current.saved = d.body
    st.current.sig = signature(editor.getJSON() as PMNode)
    st.current.loaded = true
    st.current.dirty = false
    setData(d)
  }

  useEffect(() => {
    let live = true
    st.current.loaded = false
    api
      .page(id)
      .then((d) => live && apply(d))
      .catch((e) => toast(tt('common.error', { msg: String(e?.message ?? e) })))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, id])

  // the graph changed: text may have been changed by the app (rename, new subpage …) or on disk
  useEffect(() => {
    if (!st.current.loaded || st.current.dirty || st.current.saving) return
    let live = true
    api
      .page(id)
      .then((d) => {
        if (!live || st.current.dirty || st.current.saving) return
        if (d.hash === st.current.hash) return
        if (d.body === st.current.saved) {
          st.current.hash = d.hash
          setData(d)
        } else apply(d)
      })
      .catch(() => {})
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphVer])

  // ------------------------------------------------------------ saving
  const flush = async (): Promise<void> => {
    const s = st.current
    clearTimeout(s.timer)
    if (s.saving) await s.saving
    if (!editor || editor.isDestroyed || !s.loaded || data?.broken || s.meta === null) return
    const json = editor.getJSON() as PMNode
    const body = serializeMarkdown(json, s.meta, resolver())
    if (body === s.saved) {
      s.dirty = false
      return
    }
    const run = async () => {
      try {
        const before = new G(getState().graph, getState().theme).kids(id)
        const r = await api.save(id, body, s.hash, s.saved)
        if (r.conflict !== null && r.conflict !== undefined) {
          const v = await openModal<'mine' | 'disk' | null>({ kind: 'conflict', id, mine: body, disk: r.conflict })
          if (v === 'mine') {
            const r2 = await api.forceSave(id, body)
            s.hash = r2.hash
            s.saved = body
            await reloadGraph()
          } else if (v === 'disk') {
            const d = await api.page(id)
            s.saving = null
            apply(d)
            await reloadGraph()
          }
          return
        }
        s.hash = r.hash
        s.saved = body
        const sig = signature(json)
        if (r.detached?.length) {
          // an empty subpage removed from the text (made by mistake) goes to the
          // trash instead of staying on the top level of the tree
          // fresh graph: the page has left this parent by now
          const gr = await api.graph().catch(() => getState().graph)
          const trashed: string[] = []
          for (const c of r.detached) {
            const p = gr.pages[c]
            if (!p || p.children.length || p.parents.some((x) => x !== id)) continue
            if (!(await isEmptyPage(c))) continue
            try {
              trashed.push((await api.remove(c, 'withChildren')).entry)
            } catch {
              /* stays detached */
            }
          }
          toast(tt(trashed.length === r.detached.length ? 'pages.emptySubRemoved' : 'pages.detached'), {
            label: tt('common.undo'),
            run: async () => {
              await flush()
              for (const e of trashed) await api.restore(e)
              // back to the original place: before the next subpage that is still there
              for (const c of r.detached) {
                const i = before.indexOf(c)
                const next = before.slice(i + 1).find((x) => !r.detached.includes(x)) ?? null
                await api.attach(id, c, next)
              }
              await reloadGraph()
            },
          })
        }
        if (sig !== s.sig || r.detached?.length) {
          s.sig = sig
          await reloadGraph()
        }
      } catch (e: any) {
        toast(tt('common.error', { msg: String(e?.message ?? e) }))
      }
    }
    s.saving = run()
    await s.saving
    s.saving = null
    if (!editor.isDestroyed && s.meta) s.dirty = serializeMarkdown(editor.getJSON() as PMNode, s.meta, resolver()) !== s.saved
  }

  // ------------------------------------------------------------ editing mode
  // Desktop: the text is always editable, like Obsidian (no separate edit mode).
  // Phone: double-click starts editing as before.
  const live = useStore((s) => !s.narrow)
  useEffect(() => {
    if (!editor || editor.isDestroyed || !data) return
    const on = live && !data.broken
    if (on && !editor.isEditable) {
      st.current.editing = true
      editor.setEditable(true, false)
      touch()
    } else if (!on && st.current.editing && !editing) {
      st.current.editing = false
      editor.setEditable(false, false)
      touch()
    }
    if (!on) return
    const focus = () => {
      setEditing(true)
      if (entryRef.current) setActive(ctx.paneKey, entryRef.current)
    }
    const blur = () => {
      setEditing(false)
      flush()
    }
    editor.on('focus', focus)
    editor.on('blur', blur)
    return () => {
      editor.off('focus', focus)
      editor.off('blur', blur)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, data, live])

  const startEdit = (x?: number, y?: number) => {
    if (live) return
    if (!editor || data?.broken || st.current.editing) return
    st.current.editing = true
    editor.setEditable(true)
    setEditing(true)
    if (entryRef.current) setActive(ctx.paneKey, entryRef.current)
    let pos: number | null = null
    if (x !== undefined && y !== undefined) pos = editor.view.posAtCoords({ left: x, top: y })?.pos ?? null
    if (pos !== null) editor.chain().setTextSelection(pos).focus().run()
    else editor.commands.focus('end')
  }
  const endEdit = () => {
    if (live) {
      // Tab indents while writing, so Esc is the way out of the text
      if (afterRef.current) afterRef.current.focus({ preventScroll: true })
      else editor?.commands.blur()
      return
    }
    if (!editor || !st.current.editing) return
    st.current.editing = false
    editor.setEditable(false)
    setEditing(false)
    if (getActive(ctx.paneKey) === entryRef.current) setActive(ctx.paneKey, null)
    flush()
  }

  useEffect(() => {
    if (!editing || live) return
    const onDown = (e: PointerEvent) => {
      const el = e.target as HTMLElement
      if (!el.isConnected) return
      if (el.closest('.etb, .modal, .ctxmenu, .toasts, .pban')) return
      const ed = el.closest('.ed')
      if (ed === rootRef.current) return
      endEdit()
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])

  // save on unmount / page close
  useEffect(() => {
    return () => {
      flush()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor])

  // ------------------------------------------------------------ inserting
  const insertNodes = (nodes: PMNode[], atEndOfBlock = false) => {
    if (!editor) return
    const ed = editor
    if (atEndOfBlock) {
      const { $from } = ed.state.selection
      const pos = $from.depth >= 1 ? $from.after(1) : ed.state.doc.content.size
      ed.chain().insertContentAt(pos, nodes).run()
    } else {
      // a block inserted at the cursor would stay selected and the next insert would replace it:
      // continue in a fresh paragraph after it (empty paragraphs are not written to the file)
      const block = nodes.some((n) => !ed.schema.nodes[n.type]?.isInline)
      ed.chain().focus().insertContent(block ? [...nodes, { type: 'paragraph' }] : nodes).run()
    }
  }

  async function insertFile(f: File) {
    const kind = f.type.split('/')[0]
    try {
      await flush()
      const { path } = await api.addAttachment(id, f.name || `${kind}.${f.type.split('/')[1] ?? 'bin'}`, await blobToBase64(f))
      insertNodes([{ type: 'attachment', attrs: { path } }], !editor?.isEditable)
      if (!editor?.isEditable) await flush()
    } catch (e: any) {
      toast(tt('common.error', { msg: String(e?.message ?? e) }))
    }
  }

  const pickFile = (accept: string) =>
    new Promise<File | null>((res) => {
      const inp = document.createElement('input')
      inp.type = 'file'
      inp.accept = accept
      inp.onchange = () => res(inp.files?.[0] ?? null)
      inp.click()
    })

  /** The selected text of a right-click menu, without surrounding spaces (kept in the text). */
  const selText = (m: { from: number; to: number }) => {
    const doc = editor!.state.doc
    const raw = doc.textBetween(m.from, m.to, ' ', ' ')
    const text = raw.trim()
    // plain text only: then characters and positions match and the spaces around can stay
    if (raw.length !== m.to - m.from) return { text, from: m.from, to: m.to }
    const lead = raw.length - raw.trimStart().length
    const trail = raw.length - raw.trimEnd().length
    return { text, from: m.from + lead, to: m.to - trail }
  }
  const selAsLink = async (m: { from: number; to: number }) => {
    if (!editor) return
    const r0 = selText(m)
    if (!r0.text) return
    const r = await openModal<{ id?: string; create?: string } | null>({ kind: 'picker', mode: 'link', host: id, query: r0.text })
    editor.view.focus()
    if (!r) return
    let target = r.id ?? null
    let label = target ? new G(getState().graph, getState().theme).title(target) : r.create ?? ''
    if (!target && r.create) {
      await flush()
      target = await createPage({ title: r.create })
      label = r.create
    }
    if (!target) return
    // the selected text stays as the link's text (the page's own name only when they are the same)
    const alias = r0.text !== label ? r0.text : null
    editor.chain().focus().insertContentAt({ from: r0.from, to: r0.to }, { type: 'wikiLink', attrs: { id: target, label, alias } }).run()
    await flush()
  }
  /** The link at `pos`, if it is still there. */
  const linkAt = (pos: number) => {
    const n = editor?.state.doc.nodeAt(pos)
    return n && n.type.name === 'wikiLink' ? n : null
  }
  const linkTitle = (id: string | null) => (id ? new G(getState().graph, getState().theme).title(id) : '')
  const setLinkText = (pos: number, text: string | null) => {
    const n = linkAt(pos)
    if (!n || !editor) return
    const v = (text ?? '').replace(/[\[\]|\n]/g, ' ').trim()
    const alias = v && v !== linkTitle(n.attrs.id) ? v : null
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...n.attrs, alias }))
    editor.commands.focus()
  }
  const editLinkText = async (pos: number) => {
    const n = linkAt(pos)
    if (!n) return
    const v = await openModal<string | null>({ kind: 'prompt', title: tt('toolbar.linkText'), label: tt('toolbar.linkTextHint', { name: linkTitle(n.attrs.id) }), value: n.attrs.alias || linkTitle(n.attrs.id) })
    editor?.view.focus()
    if (v !== null) setLinkText(pos, v)
  }
  const unlink = (pos: number) => {
    const n = linkAt(pos)
    if (!n || !editor) return
    const text = n.attrs.alias || linkTitle(n.attrs.id) || n.attrs.label || n.attrs.raw || ''
    editor.chain().focus().insertContentAt({ from: pos, to: pos + n.nodeSize }, text ? { type: 'text', text } : []).run()
  }
  const selAsTag = (m: { from: number; to: number }) => {
    if (!editor) return
    const r0 = selText(m)
    const name = r0.text.replace(/^#/, '').trim().replace(/\s+/g, '-')
    if (!name || !/\p{L}/u.test(name)) {
      toast(tt('toolbar.noTag'))
      return
    }
    editor.chain().focus().insertContentAt({ from: r0.from, to: r0.to }, { type: 'tag', attrs: { name } }).run()
  }

  const actions: EdActions = {
    pick: (kind) => {
      // selected text becomes the text of the link, whatever page it goes to
      const sel = editor?.state.selection
      if (kind === 'link' && sel && !sel.empty && sel.$from.sameParent(sel.$to) && sel.$from.parent.isTextblock) return selAsLink(sel)
      hooksRef.current?.onPick(kind, editor!)
    },
    attach: async () => {
      if (!editor) return
      const r = await openModal<{ id?: string } | null>({ kind: 'picker', mode: 'attach', host: id })
      if (!r?.id) return
      await flush()
      try {
        await api.attach(id, r.id)
        await reloadGraph()
      } catch (e: any) {
        toast(tt('common.error', { msg: String(e?.message ?? e) }))
      }
    },
    tag: async () => {
      const v = await openModal<string | null>({ kind: 'prompt', title: tt('toolbar.tag'), label: tt('toolbar.tag'), value: '' })
      editor?.view.focus()
      const name = (v ?? '').replace(/^#/, '').trim().replace(/\s+/g, '-')
      if (!name || !/\p{L}/u.test(name)) return
      editor?.chain().focus().insertContent([{ type: 'tag', attrs: { name } }, { type: 'text', text: ' ' }]).run()
    },
    webLink: () => hooksRef.current?.onWebLink(editor!),
    subpage: async () => {
      if (!editor) return
      await flush()
      const sid = await createPage({ title: tt('common.newSubpage'), parent: id, embed: false })
      if (!sid) return
      insertNodes([{ type: 'embedBlock', attrs: { id: sid, label: tt('common.newSubpage') } }], true)
      await flush()
      await reloadGraph()
      if (live) {
        // desktop: open in place, name ready to type
        updatePane(ctx.paneKey, (p) => ({ open: [...p.open, `${ctx.path || id}/${sid}`] }))
        setState({ renameSub: sid })
      } else openFrom(ctx.paneIndex, sid, 'sub', true)
    },
    fromSelection: async () => {
      if (!editor) return
      const { from, to, empty } = editor.state.selection
      if (empty) {
        toast(tt('toolbar.selectFirst'))
        return
      }
      const slice = editor.state.doc.slice(from, to)
      const json = stripMd({ type: 'doc', content: (slice.content.toJSON() as PMNode[]) ?? [] })
      // inline selection: wrap into a paragraph
      if (json.content?.length && editor.schema.nodes[json.content[0].type]?.isInline) json.content = [{ type: 'paragraph', content: json.content }]
      const md = serializeMarkdown(json, null, resolver()).trim()
      const lines = md.split('\n')
      let title = pickTitle(md)
      let body: string
      if (title.length > 50) {
        title = title.slice(0, 50).replace(/\s+\S*$/, '') || title.slice(0, 50)
        body = md
      } else {
        const k = lines.findIndex((l) => l.trim())
        body = lines.slice(k + 1).join('\n').trim()
      }
      await flush()
      const sid = await createPage({ title: title || tt('common.newSubpage'), parent: id, embed: false, body: body ? body + '\n' : '' })
      if (!sid) return
      editor.chain().focus().deleteRange({ from, to }).insertContent({ type: 'embedBlock', attrs: { id: sid, label: title } }).run()
      await flush()
      await reloadGraph()
      if (live) updatePane(ctx.paneKey, (p) => ({ open: [...p.open, `${ctx.path || id}/${sid}`] }))
      else openFrom(ctx.paneIndex, sid, 'sub', true)
    },
    media: async (kind) => {
      if (!editor) return
      if (kind === 'image' || kind === 'video') {
        const f = await pickFile(kind === 'image' ? 'image/*' : 'video/mp4,video/webm')
        if (f) await insertFile(f)
        return
      }
      await flush()
      const r = await openModal<{ path: string } | null>(kind === 'drawing' ? { kind: 'drawing', pageId: id, path: null } : { kind: 'audio', pageId: id })
      if (r?.path) {
        insertNodes([{ type: 'attachment', attrs: { path: r.path } }], !editor.isEditable)
        await flush()
      }
    },
    done: () => endEdit(),
  }

  hooksRef.current = {
    onPick: async (kind, ed) => {
      const r = await openModal<{ id?: string; create?: string } | null>({ kind: 'picker', mode: kind, host: id })
      // focus at once: TipTap's focus() waits a frame, and keys typed in between would be lost
      ed.view.focus()
      if (!r) return
      let target = r.id ?? null
      let label = target ? new G(getState().graph, getState().theme).title(target) : r.create ?? ''
      if (!target && r.create) {
        await flush()
        target = await createPage(kind === 'inline' ? { title: r.create, parent: id, embed: false } : { title: r.create })
        label = r.create
      }
      if (!target) return
      ed.chain()
        .focus()
        .insertContent([{ type: kind === 'inline' ? 'inlineEmbed' : 'wikiLink', attrs: { id: target, label } }, { type: 'text', text: ' ' }])
        .run()
      await flush()
    },
    onNavigate: async (kind, value, _el, pos) => {
      if (kind === 'page') openFrom(ctx.paneIndex, value, 'link')
      else if (kind === 'tag') setState({ query: '#' + value, view: 'search' })
      else {
        const nid = await createPage({ title: value || tt('common.untitled') })
        if (!nid || !editor) return
        if (pos !== null) {
          const n = editor.state.doc.nodeAt(pos)
          if (n) editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...n.attrs, id: nid, raw: null, label: value }))
          await flush()
        }
        openFrom(ctx.paneIndex, nid, 'link', true)
      }
    },
    onWebLink: async (ed) => {
      const prev = ed.getAttributes('link').href ?? ''
      const v = await openModal<string | null>({ kind: 'prompt', title: tt('toolbar.webLink'), label: tt('toolbar.url'), value: prev || 'https://' })
      ed.view.focus()
      if (v === null) return
      const href = v.trim()
      if (!href || href === 'https://') {
        ed.chain().focus().extendMarkRange('link').unsetLink().run()
        return
      }
      if (ed.state.selection.empty && !ed.isActive('link')) ed.chain().focus().insertContent({ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }).run()
      else ed.chain().focus().extendMarkRange('link').setLink({ href }).run()
    },
    onEscape: () => endEdit(),
  }

  // registry entry (for flushAll and the pane toolbar)
  useEffect(() => {
    if (!editor) return
    const e: Entry = { id, paneKey: ctx.paneKey, editor, flush, actions, nested: !!nested }
    entryRef.current = e
    onReady?.(e)
    return register(e)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, id, ctx.paneKey])
  // keep closures fresh
  if (entryRef.current) {
    entryRef.current.flush = flush
    entryRef.current.actions = actions
  }

  const value = useMemo(() => ({ ...ctx, pageId: id, path: ctx.path || id }), [ctx, id])

  return (
    <EdCtx.Provider value={value}>
      <div
        className={'ed' + (editing ? ' editing' : '') + (nested ? ' nested' : '') + (live ? ' live' : '')}
        ref={rootRef}
        data-page={id}
        onDoubleClick={(e) => {
          const el = e.target as HTMLElement
          if (el.closest('.ed') !== rootRef.current) return
          if (el.closest('.subh, button, a, .blk')) return
          e.stopPropagation()
          startEdit(e.clientX, e.clientY)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && editing) {
            e.stopPropagation()
            endEdit()
          }
        }}
      >
        {data?.broken && <div className="warn">{t('pages.brokenWarn', { msg: data.broken })}</div>}
        <EditorContent editor={editor} />
        <span ref={afterRef} tabIndex={-1} className="ed-after" />
        {selMenu && editor && (
          <CtxMenu
            x={selMenu.x}
            y={selMenu.y}
            label={t('toolbar.selMenu')}
            onClose={closeSelMenu}
            items={selMenu.link ? [
              { label: t('toolbar.linkText'), run: () => editLinkText(selMenu.from) },
              ...(linkAt(selMenu.from)?.attrs.alias ? [{ label: t('toolbar.linkTitle'), run: () => setLinkText(selMenu.from, null) }] : []),
              { label: t('toolbar.unlink'), run: () => unlink(selMenu.from) },
            ] : [
              ...(selMenu.inline
                ? [
                    { label: t('toolbar.asLink'), run: () => selAsLink(selMenu) },
                    { label: t('toolbar.asTag'), run: () => selAsTag(selMenu) },
                  ]
                : []),
              {
                label: t('toolbar.asSub'),
                run: () => {
                  editor.commands.setTextSelection({ from: selMenu.from, to: selMenu.to })
                  actions.fromSelection()
                },
              },
            ]}
          />
        )}
      </div>
    </EdCtx.Provider>
  )
}

export type { Editor }
