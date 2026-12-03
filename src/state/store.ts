// A small global store (no external state library). Components subscribe
// with a selector and re-render when the selected value changes.
import { useSyncExternalStore, useRef } from 'react'
import type { Graph, Settings } from '../api'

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
  installing: boolean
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
  installing: false,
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
