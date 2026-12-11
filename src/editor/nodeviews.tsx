import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { EdCtx } from './registry'
import { useStore, setState } from '../state/store'
import { G } from '../state/graph'
import { useT } from '../i18n'
import { openFrom, updatePane, renamePage, newSubInPlace, openAllSubs, detachPage, deletePage } from '../state/actions'
import { Icon } from '../components/Icon'
import { RowMenu, type MenuState } from '../components/TreeKit'
import { assetUrl } from '../api'
import { attachmentKind } from './markdown'
import { PageEditor } from './PageEditor'
import { startBlockDrag } from './drag'
import { Media } from '../components/Media'

/** A subpage row: ⠿ ▸ name · n subpages · also: X · ↗, and the subpage itself when opened. */
export function SubRow({ id, grip, label }: { id: string; grip?: React.ReactNode; label?: string | null }) {
  const ctx = useContext(EdCtx)
  const t = useT()
  const gv = useStore((s) => s.graph)
  const theme = useStore((s) => s.theme)
  const childPath = `${ctx.path}/${id}`
  const open = useStore((s) => s.panes.find((p) => p.key === ctx.paneKey)?.open.includes(childPath) ?? false)
  const g = new G(gv, theme)
  const known = g.has(id)
  const cyc = ctx.path.split('/').includes(id)
  const n = known ? g.kids(id).length : 0
  const others = known ? g.parents(id).filter((p) => p !== ctx.pageId) : []
  const title = known ? g.title(id) : label ?? id
  const live = useStore((s) => !s.narrow)
  const renameSub = useStore((s) => s.renameSub)
  const rowRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLSpanElement>(null)
  const [naming, setNaming] = useState(false)
  const [menu, setMenu] = useState<MenuState | null>(null)
  // a just-created subpage: its name is edited right here
  useEffect(() => {
    if (renameSub === id && known) {
      setState({ renameSub: null })
      setNaming(true)
    }
  }, [renameSub, id, known])
  useLayoutEffect(() => {
    const el = titleRef.current
    if (!naming || !el) return
    el.focus()
    const r = document.createRange()
    r.selectNodeContents(el)
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(r)
  }, [naming])
  const finishName = async (save: boolean, thenText: boolean) => {
    const v = titleRef.current?.textContent ?? ''
    setNaming(false)
    if (save) await renamePage(id, v)
    if (thenText)
      setTimeout(() => {
        const ed = rowRef.current?.querySelector<HTMLElement>(':scope > .subb .tiptap')
        ed?.focus()
      }, 60)
  }
  const toggle = () => {
    if (!known || cyc) return
    updatePane(ctx.paneKey, (p) => ({ open: p.open.includes(childPath) ? p.open.filter((x) => x !== childPath && !x.startsWith(childPath + '/')) : [...p.open, childPath] }))
  }
  return (
    <div ref={rowRef} className={'sub' + (known ? '' : ' miss')} style={{ ['--bc' as any]: known ? g.color(id) : 'var(--line)' }} data-nav={known ? id : undefined} data-sub={id}>
      <div
        className="subh"
        contentEditable={false}
        onContextMenu={(e) => {
          if (!known || naming) return
          e.preventDefault()
          e.stopPropagation()
          setMenu({ x: e.clientX, y: e.clientY, id, parent: ctx.pageId })
        }}
      >
        {grip}
        <button
          className="tg"
          aria-expanded={open}
          aria-label={t('pages.toggle')}
          title={t('pages.toggle') + ' · Shift: ' + t('pages.expandBranch').toLowerCase()}
          onClick={(e) => (e.shiftKey || e.altKey ? openAllSubs(ctx.paneKey, childPath, !open) : toggle())}
          disabled={!known || cyc}
        >
          {open ? '▾' : '▸'}
        </button>
        {naming ? (
          <span
            ref={titleRef}
            className="subt subt-ed"
            contentEditable
            suppressContentEditableWarning
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') {
                e.preventDefault()
                finishName(true, true)
              } else if (e.key === 'Escape') {
                e.preventDefault()
                finishName(false, false)
              }
            }}
            onBlur={() => naming && finishName(true, false)}
          >
            {title}
          </span>
        ) : (
          <button className="subt" onClick={toggle} onDoubleClick={live && known ? () => setNaming(true) : undefined} title={live && known ? t('pages.renameSub') : undefined}>
            {title}
          </button>
        )}
        {n > 0 && <span className="note-s">{n === 1 ? t('pages.oneSubpage') : t('pages.nSubpages', { n })}</span>}
        {others.length > 0 && <span className="note-s">{t('pages.also', { list: others.map((o) => g.title(o)).join(', ') })}</span>}
        <span className="grow" />
        {known && live && !cyc && (
          <button className="ib" aria-label={t('pages.addSubHere')} title={t('pages.addSubHere')} onClick={() => newSubInPlace(ctx.paneKey, childPath, id)}>
            +
          </button>
        )}
        {known && live && (
          <button className="ib" aria-label={t('pages.detach')} title={t('pages.detachHint')} onClick={() => detachPage(id, ctx.pageId)}>
            ⤴
          </button>
        )}
        {known && live && (
          <button className="ib subdel" aria-label={t('pages.deleteSub', { name: title })} title={t('pages.deleteSub', { name: title })} onClick={() => deletePage(id, ctx.pageId)}>
            <Icon n="trash" />
          </button>
        )}
        {known && (
          <button className="ib" aria-label={t('pages.openBeside')} title={t('pages.openBeside')} onClick={() => openFrom(ctx.paneIndex, id, 'sub')}>
            ↗
          </button>
        )}
        {menu && createPortal(<RowMenu m={menu} onClose={() => setMenu(null)} />, document.body)}
      </div>
      {open && known && !cyc && (
        <div className="subb">
          <EdCtx.Provider value={{ ...ctx, path: childPath, pageId: id }}>
            <PageEditor id={id} nested />
          </EdCtx.Provider>
        </div>
      )}
    </div>
  )
}

export function SubBlockView({ node, editor, getPos }: NodeViewProps) {
  const t = useT()
  const id = node.attrs.id as string
  const [dragging, setDragging] = useState(false)
  return (
    <NodeViewWrapper className={dragging ? 'dragging' : ''}>
      <SubRow
        id={id}
        label={node.attrs.label}
        grip={
          <button
            className="grip"
            aria-label={t('pages.drag')}
            title={t('pages.drag')}
            onPointerDown={(e) => {
              const pos = typeof getPos === 'function' ? getPos() : undefined
              if (pos === undefined) return
              setDragging(true)
              startBlockDrag(e, editor, pos, () => setDragging(false))
            }}
          >
            ⠿
          </button>
        }
      />
    </NodeViewWrapper>
  )
}

export function AttachmentView({ node, selected }: NodeViewProps) {
  const ctx = useContext(EdCtx)
  const path = node.attrs.path as string
  const kind = attachmentKind(path)
  return (
    <NodeViewWrapper>
      <Media pageId={ctx.pageId} path={path} kind={kind} url={assetUrl(ctx.pageId, path)} selected={selected} />
    </NodeViewWrapper>
  )
}
