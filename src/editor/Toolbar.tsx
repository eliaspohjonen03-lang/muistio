import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../i18n'
import { useActive } from './registry'
import { setListType, indent, outdent } from './extensions'

type Item = { k: string; label?: string; on?: boolean; run: () => void; cls?: string }

/** A toolbar button that opens a menu below it (Text style, Insert, Table). */
function MenuButton({ k, label, items, on }: { k: string; label: string; items: Item[]; on?: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: 0, top: 0 })
  // the toolbar scrolls sideways on a narrow pane: the menu is placed on the page, not inside it
  useLayoutEffect(() => {
    if (!open || !btn.current || !menu.current) return
    const r = btn.current.getBoundingClientRect()
    const w = menu.current.getBoundingClientRect().width
    setPos({ left: Math.max(4, Math.min(r.left, innerWidth - w - 4)), top: r.bottom + 4 })
  }, [open])
  useEffect(() => {
    if (!open) return
    const off = (e: Event) => {
      if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false)
    }
    // opened with the mouse, the focus stays in the text: Esc closes the menu, not the editing
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || menu.current?.contains(e.target as Node)) return
      e.preventDefault()
      e.stopPropagation()
      setOpen(false)
    }
    document.addEventListener('pointerdown', off, true)
    document.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('pointerdown', off, true)
      document.removeEventListener('keydown', esc, true)
    }
  }, [open])
  const close = (refocus: boolean) => {
    setOpen(false)
    if (refocus) btn.current?.focus()
  }
  const onKey = (e: React.KeyboardEvent) => {
    const all = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])
    const i = all.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close(true)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus()
    } else if (e.key === 'Tab') close(false)
  }
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={'mb' + (on ? ' on' : '')}
        data-k={k}
        title={t(k)}
        // the visible text must be part of the name
        aria-label={label === t(k) ? label : `${label} ${t(k)}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault()
            setOpen(true)
            setTimeout(() => menu.current?.querySelector('button')?.focus(), 0)
          }
        }}
      >
        {label} <span aria-hidden="true">▾</span>
      </button>
      {open &&
        // on the page itself: the toolbar scrolls sideways and is a containing block (backdrop-filter)
        createPortal(
          <div className="ctxmenu etm" role="menu" aria-label={t(k)} ref={menu} style={pos} onKeyDown={onKey}>
            {items.map((x) => (
              <button
                key={x.k}
                data-k={x.k}
                type="button"
                role="menuitemcheckbox"
                aria-checked={!!x.on}
                className={(x.on ? 'on ' : '') + (x.cls ?? '')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  close(false)
                  x.run()
                }}
              >
                {x.label ?? t(x.k)}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}

/** The fixed formatting row shown at the top of a pane while its page is edited. One row: the rest is in menus. */
export function Toolbar({ paneKey }: { paneKey: number }) {
  const t = useT()
  const entry = useActive(paneKey)
  const [, force] = useReducer((x: number) => x + 1, 0)
  const ed = entry?.editor
  useEffect(() => {
    if (!ed) return
    ed.on('transaction', force)
    return () => {
      ed.off('transaction', force)
    }
  }, [ed])
  if (!entry || !ed) return null
  const a = entry.actions
  const c = () => ed.chain().focus()
  const B = ({ k, on, run, label, cls }: Item) => (
    <button
      type="button"
      className={(on ? 'on ' : '') + (cls ?? '')}
      data-k={k}
      title={t(k)}
      // the visible text must be part of the name (e.g. "1. Numbers")
      aria-label={label && label !== t(k) ? `${label} ${t(k)}` : t(k)}
      aria-pressed={on === undefined ? undefined : on}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
    >
      {label ?? t(k)}
    </button>
  )
  const heading = [1, 2, 3].find((l) => ed.isActive('heading', { level: l }))
  const style: Item[] = [
    { k: 'toolbar.paragraph', on: ed.isActive('paragraph') && !ed.isActive('codeBlock'), run: () => c().setParagraph().run() },
    { k: 'toolbar.h1', on: heading === 1, run: () => c().toggleHeading({ level: 1 }).run(), cls: 'm-h1' },
    { k: 'toolbar.h2', on: heading === 2, run: () => c().toggleHeading({ level: 2 }).run(), cls: 'm-h2' },
    { k: 'toolbar.h3', on: heading === 3, run: () => c().toggleHeading({ level: 3 }).run(), cls: 'm-h3' },
    { k: 'toolbar.bold', on: ed.isActive('bold'), run: () => c().toggleBold().run(), cls: 'fb' },
    { k: 'toolbar.italic', on: ed.isActive('italic'), run: () => c().toggleItalic().run(), cls: 'fi' },
    { k: 'toolbar.strike', on: ed.isActive('strike'), run: () => c().toggleStrike().run(), cls: 'fs' },
    { k: 'toolbar.highlight', on: ed.isActive('highlight'), run: () => c().toggleHighlight().run(), cls: 'fh' },
    { k: 'toolbar.quote', on: ed.isActive('blockquote'), run: () => c().toggleBlockquote().run() },
    {
      k: 'toolbar.code',
      on: ed.isActive('code') || ed.isActive('codeBlock'),
      run: () => (ed.state.selection.empty || ed.isActive('codeBlock') ? c().toggleCodeBlock().run() : c().toggleCode().run()),
    },
  ]
  const insert: Item[] = [
    { k: 'toolbar.table', run: () => c().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run() },
    { k: 'toolbar.image', run: () => a.media('image') },
    { k: 'toolbar.drawing', run: () => a.media('drawing') },
    { k: 'toolbar.audio', run: () => a.media('audio') },
    { k: 'toolbar.video', run: () => a.media('video') },
  ]
  const table: Item[] = [
    { k: 'toolbar.addRow', run: () => c().addRowAfter().run() },
    { k: 'toolbar.addCol', run: () => c().addColumnAfter().run() },
    { k: 'toolbar.delRow', run: () => c().deleteRow().run() },
    { k: 'toolbar.delCol', run: () => c().deleteColumn().run() },
    { k: 'toolbar.delTable', run: () => c().deleteTable().run() },
  ]
  const styled = heading !== undefined || ['bold', 'italic', 'strike', 'highlight', 'blockquote', 'code', 'codeBlock'].some((m) => ed.isActive(m))
  return (
    <div className="etb" role="toolbar" aria-label={t('toolbar.label')}>
      <B k="toolbar.link" run={() => a.pick('link')} label={'[[ ' + t('toolbar.link')} />
      <B k="toolbar.tag" run={() => a.tag()} label={'# ' + t('toolbar.tag')} />
      <span className="grp" role="group" aria-label={t('toolbar.list')}>
        <B k="toolbar.bullet" label="•" on={ed.isActive('bulletList')} run={() => setListType(ed, 'b')} />
        <B k="toolbar.numbers" label="1." on={ed.isActive('orderedList')} run={() => setListType(ed, 'n')} />
        <B k="toolbar.task" label="☑" on={ed.isActive('taskList')} run={() => c().toggleTaskList().run()} />
      </span>
      <span className="grp" role="group">
        <B k="toolbar.outdent" label="⇤" run={() => outdent(ed)} />
        <B k="toolbar.indent" label="⇥" run={() => indent(ed)} />
      </span>
      <MenuButton k="toolbar.style" label="Aa" items={style} on={styled} />
      <MenuButton k="toolbar.insert" label="+" items={insert} />
      {ed.isActive('table') && <MenuButton k="toolbar.table" label={t('toolbar.table')} items={table} />}
      <span className="grp" role="group" aria-label={t('toolbar.subpages')}>
        <B k="toolbar.subpage" label={'+ ' + t('toolbar.subpageShort')} run={() => a.subpage()} />
        <B k="toolbar.attach" label={t('toolbar.attachShort')} run={() => a.attach()} />
        <B k="toolbar.fromSelection" label={t('toolbar.fromSelectionShort')} run={() => a.fromSelection()} />
      </span>
      <span className="grow" />
      <B k="toolbar.done" run={() => a.done()} cls="done" />
    </div>
  )
}
