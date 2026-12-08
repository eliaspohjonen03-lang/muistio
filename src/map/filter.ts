// Map filters: which pages the map shows. Pure functions so that they are easy to test.
import type { G } from '../state/graph'
import type { Scope } from './layout'
import { primaryKids } from './layout'

export interface MapFilter {
  /** show levels 1..level (1 = top-level pages only); null = every level */
  level: number | null
  /** top-level pages whose branches are shown; empty = all */
  branches: string[]
  /** pages with one of these tags (and the path to them); empty = no tag filter */
  tags: string[]
  /** highlight pages modified within this many days; null = off */
  days: number | null
  /** pages cut off with the knife: each one and everything under it is hidden */
  cut: string[]
  /** pages whose branch was opened from its "+n" bubble: levels and tags do not hide anything under them */
  open: string[]
  /** hide kinds of lines */
  hide: { tree: boolean; shared: boolean; refs: boolean }
}

export interface MapTemplate {
  name: string
  f: MapFilter
}

export const NO_FILTER: MapFilter = { level: null, branches: [], tags: [], days: null, cut: [], open: [], hide: { tree: false, shared: false, refs: false } }

export function normFilter(f: Partial<MapFilter> | null | undefined): MapFilter {
  return { ...NO_FILTER, ...(f ?? {}), hide: { ...NO_FILTER.hide, ...(f?.hide ?? {}) } }
}

/** Number of active filter parts (for the badge on the Filters button). */
export function activeCount(f: MapFilter): number {
  return (f.level ? 1 : 0) + (f.branches.length ? 1 : 0) + (f.tags.length ? 1 : 0) + (f.days ? 1 : 0) + (f.cut.length ? 1 : 0) + (f.hide.tree || f.hide.shared || f.hide.refs ? 1 : 0)
}

/** Primary ancestors from the top (or the branch root) down to the direct parent. */
export function chainOf(g: G, id: string, scope: Scope | null): string[] {
  if (!scope) return g.path(id)
  const out: string[] = []
  let cur = scope.parent.get(id)
  for (let n = 0; cur && n < 500; n++) {
    out.unshift(cur)
    cur = scope.parent.get(cur)
  }
  return out
}

/** The pages of `base` that pass the filter. */
export function applyFilter(g: G, base: Set<string>, f: MapFilter, scope: Scope | null): Set<string> {
  if (!f.level && !f.branches.length && !f.tags.length && !f.cut.length) return base
  const cut = new Set(f.cut)
  const branches = new Set(f.branches)
  const opened = new Set(f.open)
  let tagged: Set<string> | null = null
  if (f.tags.length) {
    tagged = new Set()
    const want = new Set(f.tags.map((t) => t.toLowerCase()))
    for (const id of base) {
      if (!(g.p(id)?.tags ?? []).some((t) => want.has(t.toLowerCase()))) continue
      tagged.add(id)
      for (const a of chainOf(g, id, scope)) tagged.add(a)
    }
    if (scope) tagged.add(scope.root)
  }
  const out = new Set<string>()
  for (const id of base) {
    const outside = !!scope && !scope.depth.has(id)
    if (cut.has(id)) continue
    if (outside) {
      out.add(id)
      continue
    }
    const chain = chainOf(g, id, scope)
    if (chain.some((a) => cut.has(a))) continue
    // (only when the opened page itself is shown; an opened page under another opened one counts too)
    let isOpen = false
    if (opened.size)
      for (let i = 0; i < chain.length; i++) {
        if (f.level && i >= f.level && !isOpen) break
        if (opened.has(chain[i])) isOpen = true
      }
    if (f.level && chain.length >= f.level && !isOpen) continue
    if (!scope && branches.size && !branches.has(chain[0] ?? id)) continue
    if (tagged && !tagged.has(id) && !isOpen) continue
    out.add(id)
  }
  return out
}

/** For every shown page, how many pages under it are hidden (by a filter or by clustering). */
export function hiddenUnder(g: G, shown: Set<string>, scope: Scope | null, roots: string[]): Map<string, number> {
  const kidsOf = (id: string) => (scope ? scope.kids.get(id) ?? [] : primaryKids(g, id))
  const total = new Map<string, number>()
  const size = (id: string, seen: Set<string>): number => {
    const t = total.get(id)
    if (t !== undefined) return t
    let n = 0
    for (const k of kidsOf(id)) {
      if (seen.has(k)) continue
      seen.add(k)
      n += 1 + size(k, seen)
    }
    total.set(id, n)
    return n
  }
  const m = new Map<string, number>()
  const seen = new Set<string>()
  const walk = (id: string) => {
    let n = 0
    for (const k of kidsOf(id)) {
      if (seen.has(k)) continue
      seen.add(k)
      if (shown.has(k)) walk(k)
      else n += 1 + size(k, new Set(seen))
    }
    if (n && shown.has(id)) m.set(id, n)
  }
  for (const r of roots) {
    seen.add(r)
    walk(r)
  }
  return m
}

/** Every tag in use, most used first. */
export function allTags(g: G): string[] {
  const c = new Map<string, number>()
  for (const id of g.all()) for (const t of g.p(id)?.tags ?? []) c.set(t, (c.get(t) ?? 0) + 1)
  return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map((e) => e[0])
}

/** A string that changes only when the shape of the shown map changes (so the layout is not redone on every text edit). */
export function shapeKey(g: G, shown: Set<string>, scope: Scope | null, withLinks: boolean): string {
  const parts: string[] = [scope ? 's:' + scope.root : 'all', g.top().filter((t) => shown.has(t)).join(',')]
  const ids = [...shown].sort()
  for (const id of ids) {
    const ks = (scope ? scope.kids.get(id) ?? [] : primaryKids(g, id)).filter((k) => shown.has(k))
    let s = id + ':' + ks.join(',')
    if (withLinks) s += '>' + g.links(id).filter((l) => shown.has(l)).join(',')
    parts.push(s)
  }
  return parts.join('|')
}
