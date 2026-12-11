// A small global store (no external state library). Components subscribe
// with a selector and re-render when the selected value changes.
import { useSyncExternalStore, useRef } from 'react'
import type { Graph, Settings } from '../api'
import type { MapFilter, MapTemplate } from '../map/filter'

export type View = 'pages' | 'map' | 'tree' | 'search' | 'settings'

export interface Pane {
  key: number
  id: string
  /** The element in the previous pane the page was opened from. */
  from: string | null
  /** Expanded subpage paths in this pane (path = ids joined by '/'). */
  open: string[]
  sheet: null | 'conn' | 'file' | 'history'
  /** Put the cursor into the title when the page opens (new pages). */
  focusTitle?: boolean
}

/** Desktop workspace: which panes are shown and how (phone layout ignores this). */
export interface Desk {
  notes: boolean
  map: boolean
  full: null | 'notes' | 'map'
  /** share of the width for the notes pane when both are shown */
  split: number
  /** width of the side tree in px (dragged from its edge; default TREE_W) */
  treeW?: number
  treeHidden: boolean
  search: boolean
  /** map checkboxes; null = not chosen yet (first run: hierarchy and network on) */
  hier: boolean | null
  net: boolean | null
  own: boolean | null
  /** the map shows only this page's branch (null = everything) */
  scope: string | null
  /** map filters, the saved filter templates and whether the legend is open */
  mapFilter?: Partial<MapFilter> | null
  mapTemplates?: MapTemplate[]
  legend?: boolean
}

export const DESK_KEY = 'mb.desk'
function loadDesk(): Desk {
  const d: Desk = { notes: true, map: true, full: null, split: 0.5, treeHidden: false, search: false, hier: null, net: null, own: null, scope: null }
  try {
    const raw = JSON.parse(localStorage.getItem(DESK_KEY) || '{}')
    Object.assign(d, raw, { search: false })
  } catch {
    /* defaults */
  }
  return d
}

export interface Toast {
  id: number
  text: string
  action?: { label: string; run: () => void }
}

export interface State {
  ready: boolean
  vault: string | null
  version: string
  graph: Graph
  graphVer: number
  settings: Settings | null
  lang: 'fi' | 'en'
  theme: 'light' | 'dark'
  view: View
  panes: Pane[]
  toasts: Toast[]
  query: string
  editing: boolean
  mapSelect: string | null
  /** pending "pick a parent on the map" for a new page */
  mapPick: null | { name: string; origin: View }
  /** pending "place the new page in the tree" */
  treePlace: null | { name: string; origin: View }
  freshId: string | null
  narrow: boolean
  update: null | { version: string; notes: string }
  /** why the last notes folder could not be opened at start (shown on the welcome page) */
  openError: string | null
  installing: boolean
  desk: Desk
  /** a just-created subpage whose name is edited in place */
  renameSub: string | null
  /** expand/collapse every branch of the side tree */
  treeCmd: { seq: number; open: boolean } | null
}

let state: State = {
  ready: false,
  vault: null,
  version: '',
  graph: { top: [], pages: {} },
  graphVer: 0,
  settings: null,
  lang: 'fi',
  theme: 'light',
  view: 'pages',
  panes: [],
  toasts: [],
  query: '',
  editing: false,
  mapSelect: null,
  mapPick: null,
  treePlace: null,
  freshId: null,
  narrow: false,
  update: null,
  openError: null,
  installing: false,
  desk: loadDesk(),
  renameSub: null,
  treeCmd: null,
}

const subs = new Set<() => void>()

export function getState(): State {
  return state
}

export function setState(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const p = typeof patch === 'function' ? patch(state) : patch
  state = { ...state, ...p }
  subs.forEach((f) => f())
}

export function subscribe(f: () => void) {
  subs.add(f)
  return () => subs.delete(f)
}

function shallowEq(a: any, b: any) {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
  return false
}

export function useStore<T>(sel: (s: State) => T): T {
  const last = useRef<{ v: T } | null>(null)
  return useSyncExternalStore(subscribe, () => {
    const v = sel(state)
    if (last.current && shallowEq(last.current.v, v)) return last.current.v
    last.current = { v }
    return v
  })
}

let toastSeq = 1
export function toast(text: string, action?: Toast['action'], ms = 7000) {
  const id = toastSeq++
  setState((s) => ({ toasts: [...s.toasts, { id, text, action }] }))
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), ms)
}

let paneSeq = 1
export function newPane(id: string, from: string | null = null, extra: Partial<Pane> = {}): Pane {
  return { key: paneSeq++, id, from, open: [], sheet: null, ...extra }
}
