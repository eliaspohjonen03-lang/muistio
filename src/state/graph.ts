import type { Graph, GPage } from '../api'

// Branch colours go to the top-level pages in order; the first four are the
// old ones, so existing maps keep their colours and only branches 5–8 change.
export const PALETTE = {
  light: { branch: ['#e0621b', '#16789f', '#8a4fc4', '#4a5560', '#e3172f', '#2c9a3a', '#d4247f', '#0e8f9a'], pane: ['#d92f6f', '#16789f', '#e0621b', '#8a4fc4'], link: '#d92f6f', net: '#d92f6f', tag: '#16789f' },
  dark: { branch: ['#ff7b33', '#4ff5c6', '#e57bff', '#78b6ff', '#ff3348', '#a8f03c', '#ff4f9e', '#3ae0ff'], pane: ['#ff6fe8', '#4ff5c6', '#ff7b33', '#78b6ff'], link: '#ff6fe8', net: '#ffe14d', tag: '#4ff5c6' },
}

export class G {
  constructor(public g: Graph, public theme: 'light' | 'dark') {}
  p(id: string): GPage | undefined {
    return this.g.pages[id]
  }
  has(id: string) {
    return !!this.g.pages[id]
  }
  title(id: string) {
    return this.g.pages[id]?.title ?? ''
  }
  kids(id: string): string[] {
    return (this.g.pages[id]?.children ?? []).map((c) => c[0]).filter((c) => this.g.pages[c])
  }
  blockKids(id: string): string[] {
    return (this.g.pages[id]?.children ?? []).filter((c) => !c[1]).map((c) => c[0])
  }
  inlineKids(id: string): string[] {
    return (this.g.pages[id]?.children ?? []).filter((c) => c[1]).map((c) => c[0])
  }
  parents(id: string): string[] {
    const p = this.g.pages[id]
    if (!p) return []
    const ps = [...p.parents]
    if (p.primary) {
      const i = ps.indexOf(p.primary)
      if (i > 0) ps.unshift(...ps.splice(i, 1))
    }
    return ps
  }
  primary(id: string): string | null {
    return this.g.pages[id]?.primary ?? null
  }
  /** Primary ancestors from top to the direct parent. */
  path(id: string): string[] {
    const out: string[] = []
    let cur = this.primary(id)
    const seen = new Set<string>([id])
    while (cur && !seen.has(cur)) {
      out.unshift(cur)
      seen.add(cur)
      cur = this.primary(cur)
    }
    return out
  }
  depth(id: string) {
    return this.path(id).length
  }
  top(): string[] {
    return this.g.top.filter((t) => this.g.pages[t])
  }
  links(id: string): string[] {
    return this.g.pages[id]?.links ?? []
  }
  /** Number of links in the text of `a` that point to `b` (0 if none). */
  linkCount(a: string, b: string): number {
    const p = this.g.pages[a]
    const i = p ? p.links.indexOf(b) : -1
    return i < 0 ? 0 : (p!.linkN?.[i] ?? 1)
  }
  backlinks(id: string): string[] {
    const out: string[] = []
    for (const [k, v] of Object.entries(this.g.pages)) if (k !== id && v.links.includes(id)) out.push(k)
    return out.sort((a, b) => this.title(a).localeCompare(this.title(b)))
  }
  siblings(id: string): string[] {
    const s = new Set<string>()
    const ps = this.parents(id)
    if (ps.length) ps.forEach((p) => this.kids(p).forEach((k) => s.add(k)))
    else this.top().forEach((k) => s.add(k))
    s.delete(id)
    return [...s]
  }
  ancestorsAll(id: string): Set<string> {
    const s = new Set<string>()
    const st = [id]
    while (st.length) {
      const x = st.pop()!
      for (const p of this.g.pages[x]?.parents ?? []) if (!s.has(p)) (s.add(p), st.push(p))
    }
    return s
  }
  descendants(id: string): Set<string> {
    const s = new Set<string>()
    const st = [id]
    while (st.length) {
      const x = st.pop()!
      for (const c of this.kids(x)) if (!s.has(c)) (s.add(c), st.push(c))
    }
    return s
  }
  /** Branch colour: nearest custom colour on the primary path, else the palette colour of the top-level ancestor. */
  color(id: string): string {
    const chain = [...this.path(id), id]
    for (let i = chain.length - 1; i >= 0; i--) {
      const c = this.g.pages[chain[i]]?.color
      if (c) return c
    }
    const top = chain[0]
    const pal = PALETTE[this.theme].branch
    const i = this.top().indexOf(top)
    return pal[(i < 0 ? 0 : i) % pal.length]
  }
  byTitle(t: string): string | null {
    const l = t.trim().toLowerCase()
    for (const [k, v] of Object.entries(this.g.pages)) if (v.title.toLowerCase() === l) return k
    return null
  }
  all(): string[] {
    return Object.keys(this.g.pages)
  }
}
