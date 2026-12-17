// Light theme: the page's ruled lines and the lines under the text stay in step.
// Text runs on a 32 px grid; anything of another height (a subpage, a table, a
// picture, a task list) gets the extra space below it that brings the next block
// back onto the grid. The space is a decoration, never part of the document.
// The page's own lines start from the first line of text of the main editor.
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'

export const LINE = 32

interface Snap {
  /** extra px below the top-level node at a position */
  extra: Map<number, number>
  deco: DecorationSet
}
const key = new PluginKey<Snap>('ruleSnap')
const light = () => document.documentElement.dataset.theme === 'light'

/** 0..LINE, with values very close to a whole line counted as on it. */
function rest(y: number) {
  const r = ((y % LINE) + LINE) % LINE
  return r < 0.75 || r > LINE - 0.75 ? 0 : r
}

function measure(view: EditorView) {
  if (view.isDestroyed) return
  const st = key.getState(view.state)!
  if (!light() && st.extra.size === 0) return
  const want = new Map<number, number>()
  const natMb = new Map<number, number>()
  const root = view.dom as HTMLElement
  const items: { pos: number; el: HTMLElement }[] = []
  view.state.doc.forEach((_n, pos) => {
    const el = view.nodeDOM(pos)
    if (el instanceof HTMLElement) items.push({ pos, el })
  })
  if (light() && root.offsetParent && items.length) {
    const tops = items.map((it) => it.el.getBoundingClientRect().top)
    // where each node would be without the space added before
    const nat = [0]
    for (let i = 0; i + 1 < items.length; i++) nat.push(nat[i] + (tops[i + 1] - tops[i]) - (st.extra.get(items[i].pos) ?? 0))
    let moved = 0
    for (let i = 0; i + 1 < items.length; i++) {
      const top = nat[i + 1] + moved
      const r = rest(top)
      if (!r) continue
      const e = Math.round((LINE - r) * 100) / 100
      want.set(items[i].pos, e)
      natMb.set(items[i].pos, parseFloat(getComputedStyle(items[i].el).marginBottom) - (st.extra.get(items[i].pos) ?? 0))
      moved += e
    }
    // the main editor sets where the page's lines start
    const ps = root.closest<HTMLElement>('.ps')
    if (ps && !root.closest('.subb')) {
      const origin = ps.getBoundingClientRect().top - ps.scrollTop
      const phase = rest(tops[0] - origin)
      const v = phase + 'px'
      if (ps.style.getPropertyValue('--rule-y') !== v) ps.style.setProperty('--rule-y', v)
    }
  }
  const same = want.size === st.extra.size && [...want].every(([p, e]) => Math.abs((st.extra.get(p) ?? -1) - e) < 0.5)
  if (same) return
  const doc = view.state.doc
  const deco = DecorationSet.create(
    doc,
    [...want].map(([pos, e]) => Decoration.node(pos, pos + doc.nodeAt(pos)!.nodeSize, { style: `margin-bottom: ${Math.max(0, (natMb.get(pos) ?? 0) + e)}px` })),
  )
  view.dispatch(view.state.tr.setMeta(key, { extra: want, deco }).setMeta('addToHistory', false))
}

export const RuleSnap = Extension.create({
  name: 'ruleSnap',
  addProseMirrorPlugins() {
    return [
      new Plugin<Snap>({
        key,
        state: {
          init: () => ({ extra: new Map(), deco: DecorationSet.empty }),
          apply(tr, v) {
            const m = tr.getMeta(key) as Snap | undefined
            if (m) return m
            if (!tr.docChanged) return v
            // positions move with the edit; the next measure puts them right
            const extra = new Map<number, number>()
            v.extra.forEach((e, p) => extra.set(tr.mapping.map(p), e))
            return { extra, deco: v.deco.map(tr.mapping, tr.doc) }
          },
        },
        props: { decorations: (s) => key.getState(s)!.deco },
        view(view) {
          let raf = 0
          const later = () => {
            cancelAnimationFrame(raf)
            raf = requestAnimationFrame(() => measure(view))
          }
          const ro = new ResizeObserver(later)
          ro.observe(view.dom)
          // pictures and subpages change size after they load
          const mo = new MutationObserver(later)
          mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
          view.dom.addEventListener('load', later, true)
          later()
          return {
            update: later,
            destroy() {
              cancelAnimationFrame(raf)
              ro.disconnect()
              mo.disconnect()
              view.dom.removeEventListener('load', later, true)
            },
          }
        },
      }),
    ]
  },
})
