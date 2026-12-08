// Dragging subpage blocks by their ⠿ handle, with a drop line between blocks.
import type { Editor } from '@tiptap/core'

export interface DropTarget {
  /** returns true when the drop was handled outside this editor */
  (ev: PointerEvent, id: string, fromPage: string | null): Promise<boolean> | boolean
}

/** Optional handler for drops outside the editor (other pages, side tree). */
let outside: DropTarget | null = null
export function setOutsideDrop(f: DropTarget | null) {
  outside = f
}

/** Handler for a drop onto another subpage: the dragged page becomes its subpage. */
let into: ((id: string, fromPage: string | null, to: string) => Promise<void> | void) | null = null
export function setIntoDrop(f: typeof into) {
  into = f
}

export function startBlockDrag(e: React.PointerEvent, editor: Editor, pos: number, done: () => void) {
  e.preventDefault()
  e.stopPropagation()
  const view = editor.view
  const line = document.createElement('div')
  line.className = 'dropline'
  Object.assign(line.style, { position: 'fixed', zIndex: '50', pointerEvents: 'none', margin: '0', display: 'none' })
  document.body.appendChild(line)
  let target: number | null = null
  let intoId: string | null = null
  let intoEl: HTMLElement | null = null
  const hostEd = view.dom.closest('.ed[data-page]')
  const setInto = (el: HTMLElement | null) => {
    if (intoEl === el) return
    intoEl?.classList.remove('dropin')
    intoEl = el
    intoId = el?.dataset.sub ?? null
    el?.classList.add('dropin')
  }
  const sx = e.clientX
  const sy = e.clientY
  let moved = false
  const dragged = view.state.doc.nodeAt(pos)
  /** Every place the subpage may go: before each block at any depth (inside
   *  lists and quotes too) and after the last block of each container. */
  const slots = () => {
    const out: { pos: number; y: number; left: number; width: number }[] = []
    const doc = view.state.doc
    if (!dragged) return out
    const fits = (p: number) => {
      const $p = doc.resolve(p)
      return $p.parent.canReplaceWith($p.index(), $p.index(), dragged.type)
    }
    const add = (p: number, el: Element | null, after: boolean) => {
      if (!el || el.nodeType !== 1 || !fits(p)) return
      const r = (el as HTMLElement).getBoundingClientRect()
      if (!r.height) return
      out.push({ pos: p, y: after ? r.bottom + 1 : r.top - 3, left: r.left, width: r.width })
    }
    doc.descendants((n, p, parent, index) => {
      if (!n.isBlock) return false
      const el = view.nodeDOM(p) as Element | null
      add(p, el, false)
      if (parent && index === parent.childCount - 1) add(p + n.nodeSize, el, true)
      // a subpage block is drawn by its own view: nothing to look into
      return !n.isAtom && !n.isTextblock
    })
    return out
  }
  const move = (ev: PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return
    moved = true
    const r0 = view.dom.getBoundingClientRect()
    const inside = ev.clientX >= r0.left - 40 && ev.clientX <= r0.right + 40 && ev.clientY >= r0.top - 30 && ev.clientY <= r0.bottom + 30
    if (!inside) {
      line.style.display = 'none'
      target = null
      setInto(null)
      return
    }
    // over the middle of another subpage's title row: the dragged page goes into it
    const under = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null
    const sub = under?.closest<HTMLElement>('.sub[data-sub]') ?? null
    const self = view.nodeDOM(pos) as HTMLElement | null
    if (sub && !sub.classList.contains('miss') && !(self && self.contains(sub)) && !sub.contains(view.dom)) {
      const hr = sub.querySelector<HTMLElement>(':scope > .subh')?.getBoundingClientRect()
      if (hr && ev.clientY > hr.top + hr.height * 0.25 && ev.clientY < hr.bottom - hr.height * 0.25) {
        line.style.display = 'none'
        target = null
        setInto(sub)
        return
      }
    }
    setInto(null)
    // otherwise: the nearest place between blocks; at the same height the deepest one the pointer is right of
    const ss = slots()
    if (!ss.length) return
    let best = ss[0]
    let bs = Infinity
    for (const sl of ss) {
      const score = Math.abs(ev.clientY - sl.y) + (sl.left > ev.clientX + 10 ? 40 : -sl.left * 0.001)
      if (score < bs) (bs = score), (best = sl)
    }
    Object.assign(line.style, { display: 'block', left: best.left + 'px', width: best.width + 'px', top: best.y + 'px' })
    target = best.pos
  }
  const up = async (ev: PointerEvent) => {
    removeEventListener('pointermove', move)
    removeEventListener('pointercancel', up)
    line.remove()
    const toSub = intoId
    setInto(null)
    done()
    if (!moved) return
    const node = view.state.doc.nodeAt(pos)
    if (!node) return
    if (toSub) {
      if (toSub !== node.attrs.id && into) {
        const from = (hostEd as HTMLElement | null)?.dataset.page ?? null
        await into(node.attrs.id, from, toSub)
      }
      return
    }
    if (target === null) {
      const from = (view.dom.closest('.ed') as HTMLElement | null)?.dataset.page ?? null
      if (outside) await outside(ev, node.attrs.id, from)
      return
    }
    if (target >= pos && target <= pos + node.nodeSize) return
    const tr = view.state.tr
    tr.delete(pos, pos + node.nodeSize)
    tr.insert(tr.mapping.map(target), node)
    view.dispatch(tr)
  }
  addEventListener('pointermove', move)
  addEventListener('pointerup', up, { once: true })
  addEventListener('pointercancel', up, { once: true })
}
