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
  const tops = () => {
    const out: { pos: number; el: HTMLElement }[] = []
    view.state.doc.forEach((_n, off) => {
      const el = view.nodeDOM(off) as HTMLElement | null
      if (el && el.nodeType === 1) out.push({ pos: off, el })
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
    // over another subpage: its header's middle, or anywhere inside an opened one, means "into"
    const under = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null
    const sub = under?.closest<HTMLElement>('.sub[data-sub]') ?? null
    const self = view.nodeDOM(pos) as HTMLElement | null
    if (sub && !sub.classList.contains('miss') && !(self && self.contains(sub))) {
      const top = sub.parentElement?.closest('.ed[data-page]') === hostEd
      const head = sub.querySelector<HTMLElement>(':scope > .subh')
      const hr = head?.getBoundingClientRect()
      const inHead = !!hr && ev.clientY >= hr.top && ev.clientY <= hr.bottom
      const mid = !!hr && ev.clientY > hr.top + hr.height * 0.3 && ev.clientY < hr.bottom - hr.height * 0.3
      if (!top || mid || !inHead) {
        line.style.display = 'none'
        target = null
        setInto(sub)
        return
      }
    }
    setInto(null)
    const ks = tops()
    let idx = ks.length
    for (let i = 0; i < ks.length; i++) {
      const r = ks[i].el.getBoundingClientRect()
      if (ev.clientY < r.top + r.height / 2) {
        idx = i
        break
      }
    }
    const y = idx < ks.length ? ks[idx].el.getBoundingClientRect().top - 4 : ks.length ? ks[ks.length - 1].el.getBoundingClientRect().bottom + 1 : r0.top
    Object.assign(line.style, { display: 'block', left: r0.left + 'px', width: r0.width + 'px', top: y + 'px' })
    target = idx < ks.length ? ks[idx].pos : view.state.doc.content.size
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
    if (target === pos || target === pos + node.nodeSize) return
    const tr = view.state.tr
    tr.delete(pos, pos + node.nodeSize)
    tr.insert(tr.mapping.map(target), node)
    view.dispatch(tr)
  }
  addEventListener('pointermove', move)
  addEventListener('pointerup', up, { once: true })
  addEventListener('pointercancel', up, { once: true })
}
