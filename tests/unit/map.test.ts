import { describe, it, expect } from 'vitest'
import { G } from '../../src/state/graph'
import type { Graph, GPage } from '../../src/api'
import { radial } from '../../src/map/layout'
import { applyFilter, hiddenUnder, normFilter } from '../../src/map/filter'

function graph(tree: Record<string, string[]>, top: string[]): G {
  const pages: Record<string, GPage> = {}
  const mk = (id: string): GPage => ({ title: id, color: null, children: [], parents: [], primary: null, links: [], missing: [], tags: [], media: [], created: '', modified: '', broken: false })
  for (const [p, ks] of Object.entries(tree)) {
    pages[p] ??= mk(p)
    for (const k of ks) {
      pages[k] ??= mk(k)
      pages[p].children.push([k, false])
      pages[k].parents.push(p)
      pages[k].primary = p
    }
  }
  for (const t of top) pages[t] ??= mk(t)
  return new G({ top, pages } as unknown as Graph, 'light')
}

// shaped like a real vault: one page with 20 subpages, one deep branch, small branches
const big = Array.from({ length: 20 }, (_, i) => 'F' + i)
const g = graph(
  { F: big, K: ['K1', 'K2', 'K3'], K2: ['K21', 'K22'], K21: ['a', 'b', 'c', 'd'], K22: ['e', 'f', 'g'], H: ['H1', 'H2'], U: ['U1', 'U2'] },
  ['N', 'H', 'U', 'F', 'K'],
)

describe('map layout', () => {
  it('gives every page its own place: no two pages closer than 24 units', () => {
    const pos = radial(g)
    const ids = Object.keys(pos)
    expect(ids.length).toBe(g.all().length)
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const d = Math.hypot(pos[ids[i]][0] - pos[ids[j]][0], pos[ids[i]][1] - pos[ids[j]][1])
        expect(d, ids[i] + ' / ' + ids[j]).toBeGreaterThan(24)
      }
  })
  it('puts subpages further from the centre than their parent', () => {
    const pos = radial(g)
    const r = (id: string) => Math.hypot(pos[id][0], pos[id][1])
    for (const id of g.all()) {
      const p = g.primary(id)
      if (p) expect(r(id)).toBeGreaterThan(r(p))
    }
  })
  it('is deterministic', () => {
    expect(radial(g)).toEqual(radial(g))
  })
  it('lays out only the pages it is given', () => {
    const only = new Set(['F', 'K', 'K1'])
    expect(Object.keys(radial(g, only)).sort()).toEqual(['F', 'K', 'K1'])
  })
})

describe('map filters', () => {
  const all = new Set(g.all())
  it('level 2 keeps the top two levels', () => {
    const s = applyFilter(g, all, normFilter({ level: 2 }), null)
    expect(s.has('K2')).toBe(true)
    expect(s.has('K21')).toBe(false)
  })
  it('the knife hides the cut page and everything under it, and the parent shows how many', () => {
    const s = applyFilter(g, all, normFilter({ cut: ['K2'] }), null)
    for (const id of ['K2', 'K21', 'a', 'g']) expect(s.has(id)).toBe(false)
    expect(s.has('K1')).toBe(true)
    expect(hiddenUnder(g, s, null, g.top()).get('K')).toBe(10)
  })
  it('an opened branch is not hidden by the level filter', () => {
    const s = applyFilter(g, all, normFilter({ level: 2, open: ['K2'] }), null)
    expect(s.has('K21')).toBe(true)
    expect(s.has('a')).toBe(true)
    expect(s.has('F0')).toBe(true)
    expect(applyFilter(g, all, normFilter({ level: 1, open: ['K2'] }), null).has('K21')).toBe(false)
  })
  it('branches and tags', () => {
    expect([...applyFilter(g, all, normFilter({ branches: ['H'] }), null)].sort()).toEqual(['H', 'H1', 'H2'])
    g.p('a')!.tags = ['kurssi']
    expect([...applyFilter(g, all, normFilter({ tags: ['kurssi'] }), null)].sort()).toEqual(['K', 'K2', 'K21', 'a'])
  })
})
