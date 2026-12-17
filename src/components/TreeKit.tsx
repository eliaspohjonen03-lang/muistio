// Shared parts of the side tree and the Tree view: flattening, dragging rows,
// long press / right-click menu.
import { useEffect, useRef, useState } from 'react'
import { G } from '../state/graph'
import { useT } from '../i18n'
import { movePage, openMain, openFrom, deletePage, renamePage, newAt, detachPage, t as tt } from '../state/actions'
import { getState } from '../state/store'
import { open as openModal } from '../state/modals'

export interface FlatRow {
  id: string
  parent: string | null
  depth: number
  /** unique key: ids from the top joined by '/' */
  path: string
  /** ancestors on this path, index = depth (last = the row itself) */
  anc: string[]
  kids: number
  exp: boolean
}

/** Rows of the tree in display order. `isExp(path,id)` decides which branches are open. */
export function flatten(g: G, isExp: (path: string, id: string) => boolean, visible?: Set<string> | null, limit = 5000): FlatRow[] {
  const out: FlatRow[] = []
  const walk = (ids: string[], parent: string | null, depth: number, path: string, anc: string[]) => {
    for (const id of ids) {
      if (out.length >= limit) return
      if (visible && !visible.has(id)) continue
      if (anc.includes(id)) continue // loop guard
      const p = path ? `${path}/${id}` : id
      const kids = g.kids(id)
      const exp = kids.length > 0 && isExp(p, id)
      const a = [...anc, id]
      out.push({ id, parent, depth, path: p, anc: a, kids: kids.length, exp })
      if (exp) walk(kids, id, depth + 1, p, a)
    }
  }
  walk(g.top(), null, 0, '', [])
  return out
}

/** For a gap after row `a` (null = before the first row) at `level`: the parent and the sibling to insert before. */
export function gapTarget(g: G, rows: FlatRow[], i: number, level: number): { parent: string | null; before: string | null } {
  const a = i >= 0 ? rows[i] : null
  const b = rows[i + 1] ?? null
  if (!a) return { parent: null, before: b ? b.id : null }
  const parent = level === 0 ? null : level === a.depth + 1 ? a.id : a.anc[level - 1]
  let before: string | null = null
  if (b && b.depth === level && b.parent === parent) before = b.id
  else if (level === a.depth + 1 && !a.exp) before = g.kids(a.id)[0] ?? null
  return { parent, before }
}

/** Levels a gap after row i can take. */
export function gapLevels(rows: FlatRow[], i: number): [number, number] {
  const a = i >= 0 ? rows[i] : null
  const b = rows[i + 1] ?? null
  if (!a) return [0, 0]
  return [b ? b.depth : 0, a.depth + 1]
}

let suppressClick = false
/** True once after a drag ended, so the row click that follows is ignored. */
export function clickSuppressed() {
  const v = suppressClick
  suppressClick = false
  return v
}

/** Drags a tree row (mouse/pen) onto a gap ([data-gp]) or another row ([data-tree]). */
export function startRowDrag(e: React.PointerEvent, id: string, fromParent: string | null, title: string) {
  if (e.button !== 0 || e.pointerType === 'touch') return
  if ((e.target as HTMLElement).closest('button')) return
  const sx = e.clientX
  const sy = e.clientY
  const row = e.currentTarget as HTMLElement
  let on = false
  let ghost: HTMLDivElement | null = null
  let hot: HTMLElement | null = null
  const setHot = (el: HTMLElement | null, cls: string) => {
    if (hot && hot !== el) hot.classList.remove('drop', 'drop-in', 'hot')
    hot = el
    el?.classList.add(cls)
  }
  const move = (ev: PointerEvent) => {
    if (!on) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return
      on = true
      ghost = document.createElement('div')
      ghost.className = 'pghost'
      ghost.textContent = title
      document.body.appendChild(ghost)
      row.classList.add('dragging')
    }
    ghost!.style.left = ev.clientX + 12 + 'px'
    ghost!.style.top = ev.clientY + 8 + 'px'
    // near the top or bottom edge of the list: scroll it
    const sc = row.closest<HTMLElement>('.dtree, .side, .view')
    if (sc) {
      const r = sc.getBoundingClientRect()
      if (ev.clientY < r.top + 36) sc.scrollTop -= 14
      else if (ev.clientY > r.bottom - 36) sc.scrollTop += 14
    }
    const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null
    const gap = el?.closest<HTMLElement>('[data-gp]')
    const tr = el?.closest<HTMLElement>('[data-tree]')
    if (gap) setHot(gap, 'drop')
    else if (tr && tr.dataset.tree !== id) setHot(tr, 'drop-in')
    else setHot(null, '')
  }
  const up = async (ev: PointerEvent) => {
    removeEventListener('pointermove', move)
    removeEventListener('pointerup', up)
    ghost?.remove()
    row.classList.remove('dragging')
    const h = hot
    setHot(null, '')
    if (!on) return
    suppressClick = true
    setTimeout(() => (suppressClick = false), 300)
    void ev
    if (!h) return
    if (h.dataset.gp !== undefined) {
      const to = h.dataset.gp || null
      const before = h.dataset.gb || null
      if (before === id) return
      await movePage(id, fromParent, to, before)
    } else if (h.dataset.tree) await movePage(id, fromParent, h.dataset.tree, null)
  }
  addEventListener('pointermove', move)
  addEventListener('pointerup', up)
}

/** Long press (touch) opens the row menu. One press at a time, so the timer is shared. */
let lpTimer: any = 0
let lpStart: [number, number] | null = null
export function longPress(onLong: (x: number, y: number) => void) {
  return {
    onPointerDown: (e: React.PointerEvent) => {
      clearTimeout(lpTimer)
      if (e.pointerType !== 'touch') return
      const x = e.clientX
      const y = e.clientY
      lpStart = [x, y]
      lpTimer = setTimeout(() => {
        suppressClick = true
        setTimeout(() => (suppressClick = false), 600)
        onLong(x, y)
      }, 550)
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (lpStart && Math.hypot(e.clientX - lpStart[0], e.clientY - lpStart[1]) > 8) clearTimeout(lpTimer)
    },
    onPointerUp: () => clearTimeout(lpTimer),
    onPointerCancel: () => clearTimeout(lpTimer),
  }
}

export interface MenuState {
  x: number
  y: number
  id: string
  parent: string | null
}

/** Row menu: open, open beside, rename, new subpage, move, delete. */
export function RowMenu({ m, onClose, extra = [] }: { m: MenuState; onClose: () => void; extra?: { label: string; run: () => void }[] }) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: m.x, top: m.y })
  useEffect(() => {
    const el = ref.current
    if (el) {
      const r = el.getBoundingClientRect()
      setPos({ left: Math.max(4, Math.min(m.x, innerWidth - r.width - 4)), top: Math.max(4, Math.min(m.y, innerHeight - r.height - 4)) })
      el.querySelector('button')?.focus()
    }
    const off = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    setTimeout(() => {
      document.addEventListener('pointerdown', off, true)
      document.addEventListener('keydown', key)
    }, 0)
    return () => {
      document.removeEventListener('pointerdown', off, true)
      document.removeEventListener('keydown', key)
    }
  }, [m, onClose])
  const run = (f: () => void) => () => {
    onClose()
    f()
  }
  const g = () => new G(getState().graph, getState().theme)
  return (
    <div className="ctxmenu" role="menu" ref={ref} style={pos} aria-label={t('tree.menu')}>
      {extra.map((x) => (
        <button key={x.label} role="menuitem" onClick={run(x.run)}>
          {x.label}
        </button>
      ))}
      <button role="menuitem" onClick={run(() => openMain(m.id))}>
        {t('common.open')}
      </button>
      {getState().panes.length > 0 && (
        <button role="menuitem" data-k="openBeside" onClick={run(() => openFrom(getState().panes.length - 1, m.id, null))}>
          {t('pages.openBeside')}
        </button>
      )}
      <button
        role="menuitem"
        onClick={run(async () => {
          const v = await openModal<string | null>({ kind: 'prompt', title: t('tree.rename'), label: t('newPage.name'), value: g().title(m.id) })
          if (v !== null) renamePage(m.id, v)
        })}
      >
        {t('tree.rename')}
      </button>
      <button role="menuitem" onClick={run(() => newAt(m.id, null))}>
        {t('tree.newSub')}
      </button>
      <button
        role="menuitem"
        onClick={run(async () => {
          const r = await openModal<{ id?: string; top?: boolean } | null>({ kind: 'picker', mode: 'move', host: m.id })
          if (!r) return
          if (r.top) await movePage(m.id, m.parent, null, null)
          else if (r.id) await movePage(m.id, m.parent, r.id, null)
        })}
      >
        {t('tree.move')}
      </button>
      {m.parent && (
        <button role="menuitem" title={t('pages.detachHint')} onClick={run(() => detachPage(m.id, m.parent!))}>
          {t('pages.detach')}
        </button>
      )}
      <button role="menuitem" onClick={run(() => deletePage(m.id, m.parent))} style={{ color: '#c0392b' }}>
        {t('common.delete')}
      </button>
    </div>
  )
}

export { tt }
