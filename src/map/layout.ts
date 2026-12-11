// Deterministic map layouts. The same data always gives the same map.
import type { G } from '../state/graph'

export type Pos = Record<string, [number, number]>

export const RING = 170

/** Seeded PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Primary tree: children whose primary parent is `id` (top level for null). */
export function primaryKids(g: G, id: string | null): string[] {
  if (id === null) return g.top()
  return g.kids(id).filter((k) => g.primary(k) === id)
}

/** Minimum distance along the arc between neighbouring pages (world units ≈ px at zoom 1). */
const GAP = 34
const GAP_TOP = 56
/** Widest fan a page may spread its subpages over (the first level from the centre may use the whole circle). */
const FAN = (160 * Math.PI) / 180

/**
 * Radial fan tree, the shared core of the hierarchy layouts. The centre is
 * either the virtual root (top-level pages around it) or one branch root.
 * Every subtree gets an angle proportional to its number of leaves, so sectors
 * never overlap and hierarchy lines do not cross. The distance to the next
 * level is chosen per parent: far enough that neighbouring subpages are at
 * least GAP apart on their arc, so a page with 20 subpages gets longer arms
 * than one with three. A sector wider than FAN is narrowed and the angle it
 * gives up goes to its siblings, so no part of the circle is left empty.
 */
function fan(g: G, roots: string[], kidsOf: (id: string) => string[], center: [number, number] | null): Pos {
  const leaves = new Map<string, number>()
  const count = (id: string, seen: Set<string>): number => {
    const ks = kidsOf(id).filter((k) => !seen.has(k))
    ks.forEach((k) => seen.add(k))
    const n = ks.length ? ks.reduce((s, k) => s + count(k, seen), 0) : 1
    leaves.set(id, n)
    return n
  }
  const seen0 = new Set<string>(roots)
  roots.forEach((r) => count(r, seen0))

  // Angles for siblings: proportional to weight, none wider than `cap`;
  // what a capped sibling gives up is shared among the others (water filling).
  const share = (ws: number[], total: number, cap: number) => {
    const out = ws.map(() => 0)
    let free = ws.map((_, i) => i)
    let left = total
    for (let round = 0; round < ws.length && free.length; round++) {
      const sum = free.reduce((s, i) => s + ws[i], 0) || 1
      const over = free.filter((i) => (left * ws[i]) / sum > cap)
      if (!over.length) {
        for (const i of free) out[i] = (left * ws[i]) / sum
        return out
      }
      for (const i of over) (out[i] = cap), (left -= cap)
      free = free.filter((i) => !over.includes(i))
    }
    return out
  }

  // Room a page needs from its neighbours on its arc: labels are horizontal, so
  // where the arc runs sideways (above and below the centre) neighbours need
  // the label's width, where it runs up and down only a line's height.
  const need = (id: string, theta: number, gap: number, px: number) => {
    const w = Math.min(24, g.title(id).length) * px + 14
    const s2 = Math.sin(theta) ** 2
    return gap + Math.max(0, w - gap) * s2 * 0.3
  }

  let order = new Map<string | null, string[]>()
  const ordered = (id: string | null, ks: string[]) => order.get(id) ?? ks

  const place = () => {
    const out: Pos = {}
    const seen = new Set<string>(roots)
    const c = center ?? [0, 0]
    // the first ring: the whole circle
    const top = ordered(null, roots)
    const tw = top.map((k) => (leaves.get(k) ?? 1) + 4)
    const tspan = share(tw, Math.PI * 2, center ? Math.PI * 2 : FAN + 0.4)
    let r1 = 0
    if (top.length > 1) {
      r1 = RING * (top.length > 3 ? 1.8 : 1)
      let a = -Math.PI / 2
      top.forEach((k, i) => {
        r1 = Math.max(r1, need(k, a + tspan[i] / 2, GAP_TOP, 8.5) / Math.min(tspan[i], Math.PI))
        a += tspan[i]
      })
      r1 = Math.min(r1, RING * 3)
    }
    if (center) out[roots[0]] = c
    const walk = (id: string, rp: number, a0: number, a1: number) => {
      const ks = ordered(id, kidsOf(id).filter((k) => !seen.has(k)))
      if (!ks.length) return
      ks.forEach((k) => seen.add(k))
      const width = a1 - a0
      const ws = ks.map((k) => leaves.get(k) ?? 1)
      const spans = share(ws, width, FAN)
      const used = spans.reduce((s, x) => s + x, 0)
      // the smallest slot decides how far out the subpages must go
      let a = (a0 + a1) / 2 - used / 2
      let r = rp + RING * (rp === 0 ? 1 : 0.8)
      let a2 = a
      ks.forEach((k, i) => {
        r = Math.max(r, need(k, a2 + spans[i] / 2, GAP, 7) / Math.max(spans[i], 1e-3))
        a2 += spans[i]
      })
      r = Math.min(r, rp + RING * 2.5)
      ks.forEach((k, i) => {
        const mid = a + spans[i] / 2
        out[k] = [c[0] + Math.cos(mid) * r, c[1] + Math.sin(mid) * r]
        walk(k, r, a, a + spans[i])
        a += spans[i]
      })
    }
    if (center) walk(roots[0], 0, -Math.PI / 2, (3 * Math.PI) / 2)
    else {
      let a = -Math.PI / 2
      top.forEach((k, i) => {
        const mid = a + tspan[i] / 2
        out[k] = [Math.cos(mid) * r1, Math.sin(mid) * r1]
        walk(k, r1, a, a + tspan[i])
        a += tspan[i]
      })
    }
    return out
  }

  let pos = place()
  // Siblings ordered by the mean direction of the pages they reference (two
  // passes): fewer reference lines across the map, each page still inside its
  // parent's sector.
  const c = center ?? [0, 0]
  const angle = (id: string) => {
    const p = pos[id]
    return p ? Math.atan2(p[1] - c[1], p[0] - c[0]) : 0
  }
  for (let pass = 0; pass < 2; pass++) {
    const next = new Map<string | null, string[]>()
    const seen = new Set<string>(roots)
    const sortKids = (ks: string[]) => {
      if (ks.length < 2) return ks
      const base = ks.map((k) => angle(k))
      const bary = ks.map((k, i) => {
        const nb = [...g.links(k), ...g.backlinks(k)].filter((x) => pos[x])
        if (!nb.length) return base[i]
        let s = 0
        for (const x of nb) {
          let d = angle(x) - base[i]
          while (d > Math.PI) d -= 2 * Math.PI
          while (d < -Math.PI) d += 2 * Math.PI
          s += d
        }
        return base[i] + (0.5 * s) / nb.length
      })
      const idx = ks.map((_, i) => i).sort((a, b) => bary[a] - bary[b] || a - b)
      return idx.map((i) => ks[i])
    }
    if (!center) next.set(null, sortKids(ordered(null, roots)))
    const visit = (id: string) => {
      const ks = ordered(id, kidsOf(id).filter((k) => !seen.has(k)))
      ks.forEach((k) => seen.add(k))
      next.set(id, sortKids(ks))
      for (const k of ks) visit(k)
    }
    roots.forEach(visit)
    order = next
    pos = place()
  }
  return pos
}

/** Hierarchy of the whole vault (or of the pages in `only`): top-level pages around the centre. */
export function radial(g: G, only?: Set<string>): Pos {
  const keep = (k: string) => !only || only.has(k)
  const top = g.top().filter(keep)
  return fan(g, top, (id) => primaryKids(g, id).filter(keep), null)
}

type Edge = [string, string]

export function segCross(a: [number, number], b: [number, number], c: [number, number], d: [number, number]) {
  const o = (p: [number, number], q: [number, number], r: [number, number]) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]))
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b)
}

export function crossings(pos: Pos, edges: Edge[], limit = 4000): number {
  const es = edges.slice(0, limit)
  let n = 0
  for (let i = 0; i < es.length; i++) {
    const [a, b] = es[i]
    for (let j = i + 1; j < es.length; j++) {
      const [c, d] = es[j]
      if (a === c || a === d || b === c || b === d) continue
      if (segCross(pos[a], pos[b], pos[c], pos[d])) n++
    }
  }
  return n
}

/**
 * Network layout from references only: force-directed runs from several fixed
 * seeds, the one with fewest crossings wins and is refined by swapping pairs.
 * Pages without references go dim on an outer ring.
 */
export function network(g: G, ids: string[]): { pos: Pos; isolated: Set<string> } {
  const set = new Set(ids)
  const edges: Edge[] = []
  const seenE = new Set<string>()
  for (const a of ids)
    for (const b of g.links(a)) {
      if (!set.has(b) || a === b) continue
      const k = a < b ? a + '|' + b : b + '|' + a
      if (seenE.has(k)) continue
      seenE.add(k)
      edges.push([a, b])
    }
  const linked = new Set<string>()
  edges.forEach(([a, b]) => (linked.add(a), linked.add(b)))
  const nodes = ids.filter((i) => linked.has(i)).sort()
  const isolated = new Set(ids.filter((i) => !linked.has(i)))
  const n = nodes.length
  const index = new Map(nodes.map((x, i) => [x, i]))
  const E = edges.map(([a, b]) => [index.get(a)!, index.get(b)!] as [number, number])
  const k = 90
  const iters = n > 3000 ? 60 : n > 800 ? 150 : 300
  const run = (seed: number) => {
    const R = rng(seed)
    const span = Math.sqrt(n) * k
    const x = new Float64Array(n)
    const y = new Float64Array(n)
    for (let i = 0; i < n; i++) (x[i] = (R() - 0.5) * span), (y[i] = (R() - 0.5) * span)
    const dx = new Float64Array(n)
    const dy = new Float64Array(n)
    let temp = span / 8
    const cell = k * 2
    for (let it = 0; it < iters; it++) {
      dx.fill(0)
      dy.fill(0)
      // repulsion with a grid (neighbouring cells only)
      const grid = new Map<string, number[]>()
      for (let i = 0; i < n; i++) {
        const key = Math.floor(x[i] / cell) + ',' + Math.floor(y[i] / cell)
        const a = grid.get(key)
        if (a) a.push(i)
        else grid.set(key, [i])
      }
      for (let i = 0; i < n; i++) {
        const cx = Math.floor(x[i] / cell)
        const cy = Math.floor(y[i] / cell)
        for (let ox = -1; ox <= 1; ox++)
          for (let oy = -1; oy <= 1; oy++) {
            const a = grid.get(cx + ox + ',' + (cy + oy))
            if (!a) continue
            for (const j of a) {
              if (j <= i) continue
              let ddx = x[i] - x[j]
              let ddy = y[i] - y[j]
              let d2 = ddx * ddx + ddy * ddy
              if (d2 < 0.01) (ddx = 0.1 * (i - j)), (ddy = 0.1), (d2 = 0.02)
              const f = (k * k) / d2
              dx[i] += ddx * f
              dy[i] += ddy * f
              dx[j] -= ddx * f
              dy[j] -= ddy * f
            }
          }
      }
      for (const [a, b] of E) {
        const ddx = x[a] - x[b]
        const ddy = y[a] - y[b]
        const d = Math.sqrt(ddx * ddx + ddy * ddy) + 0.01
        const f = d / k
        dx[a] -= ddx * f
        dy[a] -= ddy * f
        dx[b] += ddx * f
        dy[b] += ddy * f
      }
      for (let i = 0; i < n; i++) {
        // weak gravity keeps components together
        dx[i] -= x[i] * 0.01
        dy[i] -= y[i] * 0.01
        const d = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i]) + 0.01
        const m = Math.min(d, temp)
        x[i] += (dx[i] / d) * m
        y[i] += (dy[i] / d) * m
      }
      temp *= 0.97
    }
    const p: Pos = {}
    nodes.forEach((id, i) => (p[id] = [x[i], y[i]]))
    return p
  }
  let best: Pos = {}
  let bestC = Infinity
  const seeds = n > 3000 ? [1] : n > 800 ? [1, 2] : [1, 2, 3, 4]
  for (const s of seeds) {
    const p = run(s)
    const c = crossings(p, edges)
    if (c < bestC) (best = p), (bestC = c)
  }
  // refine: swap pairs of linked pages' positions when it removes crossings
  if (n <= 400 && bestC > 0) {
    const R = rng(7)
    for (let t = 0; t < 300; t++) {
      const a = nodes[Math.floor(R() * n)]
      const b = nodes[Math.floor(R() * n)]
      if (a === b) continue
      const pa = best[a]
      best[a] = best[b]
      best[b] = pa
      const c = crossings(best, edges)
      if (c < bestC) bestC = c
      else {
        best[b] = best[a]
        best[a] = pa
      }
    }
  }
  // isolated pages on an outer ring
  let rmax = 0
  for (const id of nodes) rmax = Math.max(rmax, Math.hypot(best[id][0], best[id][1]))
  const iso = [...isolated].sort((a, b) => g.title(a).localeCompare(g.title(b)))
  const r = rmax + RING
  iso.forEach((id, i) => {
    const a = (i / Math.max(1, iso.length)) * Math.PI * 2 - Math.PI / 2
    best[id] = [Math.cos(a) * (r + (i % 2) * 40), Math.sin(a) * (r + (i % 2) * 40)]
  })
  return { pos: best, isolated }
}

/** Places pages that have no position next to their parent, without moving others. */
export function placeNew(g: G, pos: Pos, ids: string[]) {
  const out: Pos = { ...pos }
  let changed = false
  // parents before their subpages, so a new subpage lands beside its new parent
  const depth = (id: string) => {
    let d = 0
    for (let x: string | null | undefined = id, n = 0; x && n < 50; n++) {
      x = g.primary(x) ?? g.parents(x)[0]
      if (x) d++
    }
    return d
  }
  const todo = ids.filter((id) => !out[id])
  if (todo.length > 1) {
    const dm = new Map(todo.map((id) => [id, depth(id)]))
    todo.sort((a, b) => dm.get(a)! - dm.get(b)!)
  }
  for (const id of todo) {
    if (out[id]) continue
    const par = g.primary(id) ?? g.parents(id)[0]
    const base = par && out[par] ? out[par] : [0, 0]
    // a free spot on a small circle around the parent
    const used = Object.values(out).filter(Boolean)
    let best: [number, number] = [base[0] + 60, base[1]]
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2 + Math.atan2(base[1], base[0])
      const c: [number, number] = [base[0] + Math.cos(a) * 70, base[1] + Math.sin(a) * 70]
      if (used.every((u) => Math.hypot(u[0] - c[0], u[1] - c[1]) > 45)) {
        best = c
        break
      }
    }
    out[id] = best
    changed = true
  }
  return changed ? out : pos
}

/** Pages of one branch: the root and everything under it through any parent,
 *  each page placed under the parent nearest to the root. `outside` = pages
 *  outside the branch that link to or from it. */
export interface Scope {
  root: string
  depth: Map<string, number>
  parent: Map<string, string>
  kids: Map<string, string[]>
  outside: Set<string>
}

export function branchScope(g: G, root: string, back: Map<string, string[]>, withLinks: boolean, limit = 5000): Scope {
  const depth = new Map<string, number>([[root, 0]])
  const parent = new Map<string, string>()
  const kids = new Map<string, string[]>()
  let front = [root]
  while (front.length && depth.size < limit) {
    const nx: string[] = []
    for (const id of front) {
      const ks: string[] = []
      for (const k of g.kids(id)) {
        if (depth.has(k)) continue
        depth.set(k, depth.get(id)! + 1)
        parent.set(k, id)
        ks.push(k)
        nx.push(k)
      }
      kids.set(id, ks)
    }
    front = nx
  }
  const outside = new Set<string>()
  if (withLinks)
    for (const id of depth.keys())
      for (const x of [...g.links(id), ...(back.get(id) ?? [])]) if (!depth.has(x) && g.has(x)) outside.add(x)
  return { root, depth, parent, kids, outside }
}

/** Radial layout of a branch: its root in the middle, linked outside pages on a ring around it. */
export function branchRadial(g: G, s: Scope, back: Map<string, string[]>, only?: Set<string>): Pos {
  const keep = (k: string) => !only || only.has(k)
  const pos: Pos = fan(g, [s.root], (id) => (s.kids.get(id) ?? []).filter(keep), [0, 0])
  let rmax = 0
  for (const p of Object.values(pos)) rmax = Math.max(rmax, Math.hypot(p[0], p[1]))
  // outside pages: on a ring beyond the branch, towards the pages they connect to
  const out = [...s.outside].filter(keep)
  if (out.length) {
    const R = rmax + RING * 1.2
    const want = out.map((x, i) => {
      let sx = 0
      let sy = 0
      for (const y of [...g.links(x), ...(back.get(x) ?? [])]) {
        const p = s.depth.has(y) ? pos[y] : null
        if (p && (p[0] || p[1])) {
          const l = Math.hypot(p[0], p[1])
          sx += p[0] / l
          sy += p[1] / l
        }
      }
      return sx || sy ? Math.atan2(sy, sx) : -Math.PI / 2 + (i / out.length) * Math.PI * 2
    })
    const idx = out.map((_, i) => i).sort((a, b) => want[a] - want[b])
    const gap = Math.min((Math.PI * 2) / out.length, 130 / R)
    const ang: number[] = []
    for (const i of idx) {
      const prev = ang.length ? ang[ang.length - 1] : -Infinity
      ang.push(Math.max(want[i], prev + gap))
    }
    idx.forEach((i, j) => (pos[out[i]] = [Math.cos(ang[j]) * R, Math.sin(ang[j]) * R]))
  }
  return pos
}

/**
 * Branch sizes for the line widths: for every page, how many pages its primary subtree holds (itself included),
 * and the largest first-level branch (top-level pages, or in a branch view the branch root's children).
 * Hidden pages count too, so a filter does not change the widths. One pass; cycles are cut.
 */
export function branchSizes(g: G, scope: Scope | null): { n: Map<string, number>; max: number } {
  const kidsOf = (id: string) => (scope ? scope.kids.get(id) ?? [] : primaryKids(g, id))
  const roots = scope ? [scope.root] : g.top()
  const n = new Map<string, number>()
  const seen = new Set<string>()
  // iterative post-order: a page is summed after all its children
  const stack: [string, boolean][] = []
  for (const r of roots) if (!seen.has(r)) (seen.add(r), stack.push([r, false]))
  while (stack.length) {
    const [id, done] = stack.pop()!
    if (done) {
      let s = 1
      for (const k of kidsOf(id)) s += n.get(k) ?? 0
      n.set(id, s)
      continue
    }
    stack.push([id, true])
    for (const k of kidsOf(id)) if (!seen.has(k)) (seen.add(k), stack.push([k, false]))
  }
  let max = 1
  for (const k of scope ? kidsOf(scope.root) : roots) max = Math.max(max, n.get(k) ?? 1)
  return { n, max }
}

export const LINE_MIN = 1
export const LINE_MAX = 12

/** Width (screen px) of a hierarchy line down to a branch of `n` pages; `max` is the largest first-level branch. */
export function lineWidth(n: number, max: number, wmax = LINE_MAX, wmin = LINE_MIN): number {
  if (max <= 1 || n <= 1) return wmin
  return wmin + ((wmax - wmin) * (Math.sqrt(Math.min(n, max)) - 1)) / (Math.sqrt(max) - 1)
}

/** Width of a reference line for n links between two pages (both ways):
 *  1 → 1 px, 2 → 1.6, 4 → 2.2, at most 3 px, so the hierarchy stays stronger. */
export function refWidth(n: number): number {
  return Math.min(3, 1 + 0.6 * Math.log2(Math.max(1, n)))
}
