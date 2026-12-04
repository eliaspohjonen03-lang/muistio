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

/**
 * Radial tree: root in the middle, levels on rings. Each subtree gets an angle
 * proportional to its number of leaves. Siblings are ordered by the barycentre
 * of their references (two passes), which reduces crossings of reference lines
 * while keeping every page inside its parent's sector.
 */
export function radial(g: G): Pos {
  const leaves = new Map<string, number>()
  const count = (id: string | null, seen: Set<string>): number => {
    const ks = primaryKids(g, id).filter((k) => !seen.has(k))
    if (!ks.length) return 1
    let n = 0
    for (const k of ks) {
      seen.add(k)
      n += count(k, seen)
    }
    if (id) leaves.set(id, n)
    return n
  }
  const total = count(null, new Set())
  void total
  let order = new Map<string | null, string[]>()
  const kidsOf = (id: string | null) => order.get(id) ?? primaryKids(g, id)
  let pos: Pos = {}
  const place = () => {
    const out: Pos = {}
    const seen = new Set<string>()
    const walk = (id: string | null, a0: number, a1: number, depth: number) => {
      // Children stay in front of their parent: on the next ring they may spread
      // only over the angle that ring can reach without crossing the parent's
      // ring (2·acos(r/(r+1))). Without this, a lone big branch got almost the
      // whole circle and its subpages were flung all around the map.
      if (id !== null && depth > 0) {
        const cap = 2 * Math.acos(depth / (depth + 1))
        if (a1 - a0 > cap) {
          const m = (a0 + a1) / 2
          a0 = m - cap / 2
          a1 = m + cap / 2
        }
      }
      const ks = kidsOf(id).filter((k) => !seen.has(k))
      const tot = ks.reduce((s, k) => s + (leaves.get(k) ?? 1), 0)
      let a = a0
      for (const k of ks) {
        seen.add(k)
        const span = ((a1 - a0) * (leaves.get(k) ?? 1)) / Math.max(1, tot)
        const mid = a + span / 2
        const r = (depth + 1) * RING
        out[k] = [Math.cos(mid) * r, Math.sin(mid) * r]
        walk(k, a, a + span, depth + 1)
        a += span
      }
    }
    walk(null, -Math.PI / 2, (3 * Math.PI) / 2, 0)
    return out
  }
  pos = place()
  const angle = (id: string) => {
    const p = pos[id]
    return p ? Math.atan2(p[1], p[0]) : 0
  }
  for (let pass = 0; pass < 2; pass++) {
    const next = new Map<string | null, string[]>()
    const visit = (id: string | null, seen: Set<string>) => {
      const ks = kidsOf(id).filter((k) => !seen.has(k))
      ks.forEach((k) => seen.add(k))
      if (ks.length > 1) {
        const base = ks.map((k) => angle(k))
        const bary = ks.map((k, i) => {
          const nb = [...g.links(k), ...g.backlinks(k)].filter((x) => pos[x])
          if (!nb.length) return base[i]
          // mean direction of neighbours, unwrapped near the sibling's own angle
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
        next.set(id, idx.map((i) => ks[i]))
      } else next.set(id, ks)
      for (const k of ks) visit(k, seen)
    }
    visit(null, new Set())
    order = next
    pos = place()
  }
  return pos
}

type Edge = [string, string]

function segCross(a: [number, number], b: [number, number], c: [number, number], d: [number, number]) {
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
export function branchRadial(g: G, s: Scope, back: Map<string, string[]>): Pos {
  const pos: Pos = { [s.root]: [0, 0] }
  const leaves = new Map<string, number>()
  const count = (id: string): number => {
    const ks = s.kids.get(id) ?? []
    const n = ks.length ? ks.reduce((a, k) => a + count(k), 0) : 1
    leaves.set(id, n)
    return n
  }
  count(s.root)
  let maxD = 0
  const walk = (id: string, a0: number, a1: number, depth: number) => {
    if (depth > 0) {
      const cap = 2 * Math.acos(depth / (depth + 1))
      if (a1 - a0 > cap) {
        const m = (a0 + a1) / 2
        a0 = m - cap / 2
        a1 = m + cap / 2
      }
    }
    const ks = s.kids.get(id) ?? []
    const tot = ks.reduce((a, k) => a + (leaves.get(k) ?? 1), 0)
    let a = a0
    for (const k of ks) {
      const span = ((a1 - a0) * (leaves.get(k) ?? 1)) / Math.max(1, tot)
      const mid = a + span / 2
      const r = (depth + 1) * RING
      pos[k] = [Math.cos(mid) * r, Math.sin(mid) * r]
      maxD = Math.max(maxD, depth + 1)
      walk(k, a, a + span, depth + 1)
      a += span
    }
  }
  walk(s.root, -Math.PI / 2, (3 * Math.PI) / 2, 0)
  // outside pages: on a ring beyond the branch, towards the pages they connect to
  const out = [...s.outside]
  if (out.length) {
    const R = (maxD + 1.2) * RING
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
