// Desktop workspace actions: notes and map side by side, either one full,
// the side tree hidden or shown. Remembered between runs (localStorage).
import { getState, setState, DESK_KEY, type Desk } from './store'
import type { Settings as S } from '../api'


export type DPane = 'notes' | 'map'

export function setDesk(patch: Partial<Desk> | ((d: Desk) => Partial<Desk>)) {
  setState((s) => {
    const p = typeof patch === 'function' ? patch(s.desk) : patch
    const d = { ...s.desk, ...p }
    if (!d.full && !d.notes && !d.map) Object.assign(d, { notes: true, map: true })
    try {
      const { search, ...keep } = d
      void search
      localStorage.setItem(DESK_KEY, JSON.stringify(keep))
    } catch {
      /* not remembered */
    }
    return { desk: d }
  })
}

export const shown = (d: Desk, p: DPane) => (d.full ? d.full === p : d[p])

/** Koti: notes and map side by side. */
export const home = () => setDesk({ notes: true, map: true, full: null })

/** Sidebar switch: show or hide one pane; the others stay as they are. */
export function togglePane(p: DPane) {
  setDesk((d) => {
    const on = shown(d, p)
    const base = d.full ? { notes: d.full === 'notes', map: d.full === 'map' } : { notes: d.notes, map: d.map }
    return { ...base, [p]: !on, full: null }
  })
}

/** Full-screen button: only this pane; pressed again, back to the split. */
export function fullPane(p: DPane) {
  setDesk((d) => (d.full === p ? { full: null, [p]: true } : { full: p, [p]: true }))
}

/** × on a pane. Closing the last one returns to Koti. */
export function closeDeskPane(p: DPane) {
  setDesk((d) => {
    if (d.full === p) return { full: null, [p]: false, ...(p === 'map' ? { notes: true } : { map: true }) }
    return { [p]: false }
  })
}

/** Makes sure a pane is visible (used when something opens a page or the map). */
export function reveal(p: DPane) {
  const d = getState().desk
  if (shown(d, p)) return
  setDesk(d.full ? { full: null, notes: true, map: true } : { [p]: true })
}

/** The map checkboxes; before the first choice they follow the old map mode. */
export function mapFlags(d: Desk, st: S | null) {
  if (d.hier !== null && d.net !== null && d.own !== null) return { hier: d.hier, net: d.net, own: d.own }
  const m = st?.mapMode ?? 'tree'
  const l = st?.mapLines ?? { h: true, s: true, l: true }
  if (m === 'free') return { hier: l.h, net: l.l, own: true }
  return { hier: m !== 'net', net: m === 'net' || m === 'both', own: false }
}

export function setMapFlag(k: 'hier' | 'net' | 'own', v: boolean) {
  const f = mapFlags(getState().desk, getState().settings)
  setDesk({ ...f, [k]: v })
}
