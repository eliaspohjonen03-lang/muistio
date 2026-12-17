// The map: a Canvas 2D renderer with its own camera, deterministic layouts
// (src/map/layout.ts) and the highlighting rules of the spec.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStore, setState, getState, toast } from '../state/store'
import { G, PALETTE } from '../state/graph'
import { useT } from '../i18n'
import { api } from '../api'
import { openOnly, setSettings, createFromDialog, newPageDialog } from '../state/actions'
import { radial, network, placeNew, primaryKids, branchScope, branchRadial, segCross, branchSizes, lineWidth, refWidth, LINE_MAX, LINE_MIN, type Pos } from '../map/layout'
import { normFilter, applyFilter, hiddenUnder, shapeKey, activeCount, allTags, chainOf, type MapFilter } from '../map/filter'
import { mapFlags, fullPane, closeDeskPane, setDesk } from '../state/desk'
import { Icon } from '../components/Icon'
import { RowMenu, type MenuState } from '../components/TreeKit'

type Mode = 'tree' | 'both' | 'net' | 'free'
const MODES: Mode[] = ['tree', 'both', 'net', 'free']
const LARGE = 1500
const ROOT = '\u0000root'

/** Recent layouts by the shape of the map: text edits do not redo the layout, any change in the hierarchy does. */
const shapeCache = new Map<string, { pos: Pos; iso: Set<string> }>()

interface Cam {
  x: number
  y: number
  z: number
}

function trunc(s: string, n = 22) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s
}

export default function MapView() {
  const t = useT()
  const gv = useStore((s) => s.graph)
  const theme = useStore((s) => s.theme)
  const vault = useStore((s) => s.vault) ?? ''
  const settings = useStore((s) => s.settings)
  const mapSelect = useStore((s) => s.mapSelect)
  const mapPick = useStore((s) => s.mapPick)
  const narrow = useStore((s) => s.narrow)
  const g = useMemo(() => new G(gv, theme), [gv, theme])
  const desk = useStore((s) => s.desk)
  // desktop: the sidebar checkboxes decide the layout and the lines; phone: the old mode buttons
  const flags = narrow ? null : mapFlags(desk, settings)
  const mode: Mode = flags
    ? flags.own
      ? 'free'
      : flags.net && !flags.hier
        ? 'net'
        : flags.hier && flags.net
          ? 'both'
          : 'tree'
    : ((MODES.includes(settings?.mapMode as Mode) ? settings?.mapMode : 'tree') as Mode)
  const lines = settings?.mapLines ?? { h: true, s: true, l: true }
  const filter = useMemo(() => normFilter(desk.mapFilter), [desk.mapFilter])
  const setFilter = (p: Partial<MapFilter>) => setDesk((d) => ({ mapFilter: { ...normFilter(d.mapFilter), ...p } }))
  const show0 = flags
    ? { tree: flags.hier, shared: flags.hier, refs: flags.net }
    : {
        tree: mode === 'tree' || mode === 'both' || (mode === 'free' && lines.h),
        shared: mode === 'tree' || mode === 'both' || (mode === 'free' && lines.s),
        refs: mode === 'both' || mode === 'net' || (mode === 'free' && lines.l),
      }
  const show = { tree: show0.tree && !filter.hide.tree, shared: show0.shared && !filter.hide.shared, refs: show0.refs && !filter.hide.refs }
  const [query, setQuery] = useState('')
  const [panel, setPanel] = useState(false)
  const [knife, setKnife] = useState(false)
  /** "show only one branch": the next click on the map picks the branch */
  const [scopePick, setScopePick] = useState(false)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [tplName, setTplName] = useState('')
  const knifeLine = useRef<null | [number, number][]>(null)
  /** the "+n" bubbles as drawn last (screen space), for clicks */
  /** reference lines in the last frame (test hook) */
  const refDrawn = useRef(0)
  const badges = useRef<{ id: string; x: number; y: number; w: number; h: number }[]>([])
  const [sel, setSel] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [withBranch, setWithBranch] = useState(true)
  const [freePos, setFreePos] = useState<Pos | null>(null)
  const [layoutVer, setLayoutVer] = useState(0)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const cam = useRef<Cam>({ x: 0, y: 0, z: 1 })
  const [, setCamVer] = useState(0)
  const raf = useRef(0)
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null)

  const all = useMemo(() => g.all(), [g])
  const large = all.length > LARGE

  // backlinks once per graph (G.backlinks scans every page)
  const back = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const id of all) for (const l of g.links(id)) (m.get(l) ?? m.set(l, []).get(l)!).push(id)
    return m
  }, [g, all])

  // desktop: the map can be limited to one branch
  const scopeId = flags && desk.scope && g.has(desk.scope) ? desk.scope : null
  const scope = useMemo(() => (scopeId ? branchScope(g, scopeId, back, show.refs) : null), [g, scopeId, back, show.refs])

  // ------------------------------------------------------------ visible pages (large vaults)
  const base = useMemo(() => {
    if (scope) return new Set([...scope.depth.keys(), ...scope.outside])
    if (!large) return new Set(all)
    const v = new Set<string>()
    for (const tp of g.top()) {
      v.add(tp)
      for (const k of primaryKids(g, tp)) v.add(k)
    }
    for (const e of expanded) {
      v.add(e)
      for (const a of g.path(e)) v.add(a)
      let front = [e]
      for (let d = 0; d < 2; d++) {
        const nx: string[] = []
        for (const f of front) for (const k of primaryKids(g, f)) (v.add(k), nx.push(k))
        front = nx
      }
    }
    if (sel && g.has(sel)) {
      let front = [sel]
      v.add(sel)
      for (const a of g.path(sel)) v.add(a)
      for (let d = 0; d < 2; d++) {
        const nx: string[] = []
        for (const f of front) for (const x of [...g.kids(f), ...g.parents(f), ...g.links(f), ...(back.get(f) ?? [])]) if (!v.has(x)) (v.add(x), nx.push(x))
        front = nx
      }
    }
    return v
  }, [large, all, g, expanded, sel, back, scope])
  const visible = useMemo(() => applyFilter(g, base, filter, scope), [g, base, filter, scope])
  const parOf = (id: string) => (scope ? scope.parent.get(id) ?? null : g.primary(id))
  // pages in each primary branch: the hierarchy lines are as thick as the branch below them is big
  const sizes = useMemo(() => branchSizes(g, scope), [g, scope])

  // highlighted pages: matches of "Find on map" and recently modified pages; the others go dim
  const spot = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q && !filter.days) return null
    const since = filter.days ? Date.now() - filter.days * 864e5 : 0
    const s = new Set<string>()
    for (const id of visible) {
      if (q && !g.title(id).toLowerCase().includes(q)) continue
      if (since && !(Date.parse(g.p(id)?.modified ?? '') >= since)) continue
      s.add(id)
    }
    return s
  }, [query, filter.days, visible, g])

  // hidden pages under each shown page (filters, the knife, large vaults): "+n" bubbles
  const clusters = useMemo(() => hiddenUnder(g, visible, scope, scope ? [scope.root] : g.top()), [g, visible, scope])

  // ------------------------------------------------------------ layout
  useEffect(() => {
    if (mode !== 'free') return
    let live = true
    api
      .layout()
      .then((l) => live && setFreePos(l.positions ?? {}))
      .catch(() => live && setFreePos({}))
    return () => {
      live = false
    }
  }, [mode, vault])

  const lkey = mode === 'both' ? 'tree' : mode
  const shape = useMemo(() => (mode === 'free' ? '' : vault + '#' + lkey + '#' + shapeKey(g, visible, scope, lkey === 'net')), [g, visible, scope, lkey, mode, vault])
  const layout = useMemo(() => {
    const ids = [...visible]
    if (mode === 'free') {
      const base = radial(g)
      const p: Pos = {}
      for (const id of ids) {
        const v = freePos?.[id] ?? base[id]
        if (v) p[id] = v
      }
      return { pos: placeNew(g, p, ids), iso: scope ? scope.outside : new Set<string>() }
    }
    // Hierarchy and network are always laid out afresh from the shown pages
    // (deterministic: the same pages always give the same map).
    const hit = shapeCache.get(shape)
    if (hit) return hit
    let r: { pos: Pos; iso: Set<string> }
    if (scope) r = { pos: lkey === 'net' ? network(g, ids).pos : branchRadial(g, scope, back, visible), iso: scope.outside }
    else if (lkey === 'net') {
      const n = network(g, ids)
      r = { pos: n.pos, iso: n.isolated }
    } else r = { pos: radial(g, visible), iso: new Set<string>() }
    shapeCache.set(shape, r)
    if (shapeCache.size > 8) shapeCache.delete(shapeCache.keys().next().value!)
    return r
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, shape, freePos, layoutVer])

  const pos = layout.pos

  // a changed layout glides into place instead of jumping
  const anim = useRef<{ from: Pos; t0: number } | null>(null)
  const prevPos = useRef<Pos | null>(null)
  const disp = useRef<Pos>({})
  if (prevPos.current !== pos) {
    const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    if (prevPos.current && mode !== 'free' && !calm && Object.keys(disp.current).length) anim.current = { from: { ...disp.current }, t0: performance.now() }
    prevPos.current = pos
  }

  // ------------------------------------------------------------ camera
  const size = () => {
    const c = canvasRef.current
    return c ? { w: c.clientWidth, h: c.clientHeight } : { w: 1, h: 1 }
  }
  const toScreen = (p: [number, number]) => {
    const { w, h } = size()
    const c = cam.current
    return [(p[0] - c.x) * c.z + w / 2, (p[1] - c.y) * c.z + h / 2] as [number, number]
  }
  const toWorld = (sx: number, sy: number) => {
    const { w, h } = size()
    const c = cam.current
    return [(sx - w / 2) / c.z + c.x, (sy - h / 2) / c.z + c.y] as [number, number]
  }
  /** Until the user pans or zooms, the map refits when its pane changes size. */
  const touched = useRef(false)
  /** Smallest zoom: the whole map can shrink to about 40 % of the pane, but never below 0.4 for a small map. */
  const zMin = useRef(0.4)
  const zoomAt = (sx: number, sy: number, f: number) => {
    touched.current = true
    const c = cam.current
    const [wx, wy] = toWorld(sx, sy)
    const z = Math.max(zMin.current, Math.min(6, c.z * f))
    const { w, h } = size()
    cam.current = { z, x: wx - (sx - w / 2) / z, y: wy - (sy - h / 2) / z }
    redraw()
  }
  const fit = useCallback(() => {
    const ids = Object.keys(pos).filter((id) => visible.has(id))
    if (!ids.length) return
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity
    for (const id of ids) {
      const [x, y] = pos[id]
      ;(x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y))
    }
    const { w, h } = size()
    const cx = (x0 + x1) / 2
    const cy = (y0 + y1) / 2
    // labels keep their size on screen: leave room for each one on its own side
    let z = 1.6
    for (const id of ids) {
      const [x, y] = pos[id]
      const par = parOf(id)
      const ax = par && pos[par] && visible.has(par) ? pos[par][0] : 0
      const left = x - ax < -2
      const lw = Math.min(24, g.title(id).length) * 7.5 + 24
      const dx = x - cx
      if (dx > 1) z = Math.min(z, (w / 2 - 10 - (left ? 14 : lw)) / dx)
      if (dx < -1) z = Math.min(z, (w / 2 - 10 - (left ? lw : 14)) / -dx)
      const dy = y - cy
      if (dy > 1) z = Math.min(z, (h / 2 - 40) / dy)
      if (dy < -1) z = Math.min(z, (h / 2 - 70) / -dy)
    }
    const whole = Math.min(w / Math.max(1, x1 - x0), h / Math.max(1, y1 - y0))
    zMin.current = Math.max(0.02, Math.min(0.4, whole * 0.4))
    z = Math.max(0.4, z)
    cam.current = { x: cx, y: cy - 15 / z, z }
    redraw()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos, visible])
  const centerOn = (id: string) => {
    const p = pos[id]
    if (!p) return
    cam.current = { ...cam.current, x: p[0], y: p[1], z: Math.max(cam.current.z, 1) }
    redraw()
  }

  const fitted = useRef('')
  useEffect(() => {
    const k = mode + vault + (scopeId ?? '') + '|' + (filter.level ?? '') + filter.branches.join(',') + filter.tags.join(',')
    if (fitted.current !== k && Object.keys(pos).length) {
      fitted.current = k
      fit()
    }
  }, [pos, mode, vault, fit, filter])

  useEffect(() => {
    if (mapSelect && g.has(mapSelect)) {
      setSel(mapSelect)
      setState({ mapSelect: null })
      setTimeout(() => centerOn(mapSelect), 50)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapSelect, g])

  // ------------------------------------------------------------ drawing
  const colors = PALETTE[theme]
  const draw = () => {
    const cv = canvasRef.current
    if (!cv) return
    const dpr = devicePixelRatio || 1
    const w = cv.clientWidth
    const h = cv.clientHeight
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr)
      cv.height = Math.round(h * dpr)
    }
    const ctx = cv.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    badges.current = []
    const css = getComputedStyle(cv)
    const ink = css.getPropertyValue('--ink').trim() || '#222'
    const mut = css.getPropertyValue('--mut').trim() || '#888'
    const bg = css.getPropertyValue('--mapbg').trim() || '#fff'
    const fontFam = css.getPropertyValue('--fb').trim() || 'sans-serif'
    const z = cam.current.z
    const dark = theme === 'dark'
    const ids = Object.keys(pos).filter((id) => visible.has(id))
    const focus = hover ?? sel
    const { tree, shared, refs } = show
    // highlight sets
    const pathEdges = new Set<string>()
    const related = new Set<string>()
    if (focus && g.has(focus)) {
      related.add(focus)
      const chain = [...g.path(focus), focus]
      for (let i = 0; i < chain.length; i++) {
        related.add(chain[i])
        if (i) pathEdges.add(chain[i - 1] + '>' + chain[i])
      }
      if (!g.primary(focus)) pathEdges.add(ROOT + '>' + focus)
      for (const k of g.kids(focus)) (pathEdges.add(focus + '>' + k), related.add(k))
      for (const l of g.links(focus)) related.add(l)
      for (const b of back.get(focus) ?? []) related.add(b)
      if (chain.length) pathEdges.add(ROOT + '>' + chain[0])
    }
    const dimOthers = !!sel && focus === sel
    // positions on their way to the new layout
    let P: Pos = pos
    const an = anim.current
    if (an) {
      const k = Math.min(1, (performance.now() - an.t0) / 450)
      const e = 1 - Math.pow(1 - k, 3)
      P = {}
      for (const id of Object.keys(pos)) {
        const to = pos[id]
        const par = parOf(id)
        const from = an.from[id] ?? (par ? an.from[par] : null) ?? to
        P[id] = [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e]
      }
      if (k >= 1) anim.current = null
      else requestAnimationFrame(() => drawRef.current())
    }
    disp.current = P
    const S = (id: string) => (id === ROOT ? toScreen([0, 0]) : toScreen(P[id]))
    const faded = (id: string) => !!spot && !spot.has(id)
    const onScreen = (p: [number, number], m = 60) => p[0] > -m && p[0] < w + m && p[1] > -m && p[1] < h + m
    const glow = dark && ids.length < 2500

    // hierarchy lines (primary): solid, branch colour, as thick as the branch below them is big
    // (square root of its page count, from LINE_MIN for one page to LINE_MAX for the largest first-level branch).
    // In a branch, counts and parents come from the branch. Widths are screen pixels; when zoomed far out the
    // maximum shrinks so that the thick lines do not cover the pages and their names.
    const dep = (id: string) => (scope ? (scope.depth.get(id) ?? 3) : g.depth(id))
    if (tree) {
      const z = cam.current.z
      const wmax = LINE_MIN + (LINE_MAX - LINE_MIN) * Math.min(1, Math.max(0.3, Math.sqrt(z)))
      const width = (id: string) => lineWidth(sizes.n.get(id) ?? 1, sizes.max, wmax)
      const lines: { a: [number, number]; b: [number, number]; id: string; w: number; hi: boolean; alpha: number }[] = []
      if (mode !== 'free' && !scope) {
        for (const tp of g.top()) {
          if (!pos[tp]) continue
          const hi = pathEdges.has(ROOT + '>' + tp)
          lines.push({ a: S(ROOT), b: S(tp), id: tp, w: width(tp), hi, alpha: focus && !hi ? 0.18 : 0.9 })
        }
      }
      for (const id of ids) {
        const par = parOf(id)
        if (!par || !pos[par] || !visible.has(par)) continue
        const a = S(par)
        const b = S(id)
        if (!onScreen(a, 2000) && !onScreen(b, 2000)) continue
        const hi = pathEdges.has(par + '>' + id)
        lines.push({ a, b, id, w: width(id), hi, alpha: focus && !hi ? 0.15 : faded(id) ? 0.2 : 0.85 })
      }
      // thickest first, so that the thin ones stay visible on top
      lines.sort((x, y) => y.w - x.w)
      ctx.lineCap = 'round'
      for (const l of lines) {
        ctx.globalAlpha = l.alpha
        ctx.strokeStyle = g.color(l.id)
        ctx.lineWidth = l.w * (l.hi ? 2 : 1)
        if (glow && l.hi) (ctx.shadowBlur = 10), (ctx.shadowColor = g.color(l.id))
        ctx.beginPath()
        ctx.moveTo(l.a[0], l.a[1])
        ctx.lineTo(l.b[0], l.b[1])
        ctx.stroke()
        ctx.shadowBlur = 0
      }
      ctx.lineCap = 'butt'
    }
    // same subpage on another page: dotted
    if (shared) {
      ctx.setLineDash([2, 5])
      ctx.lineCap = 'round'
      for (const id of ids) {
        if (scope && !scope.depth.has(id)) continue
        const prim = parOf(id)
        for (const p of g.parents(id)) {
          if (p === prim || !pos[p] || !visible.has(p)) continue
          const a = S(p)
          const b = S(id)
          const hi = pathEdges.has(p + '>' + id) || focus === id
          ctx.globalAlpha = focus && !hi ? 0.15 : 0.8
          ctx.strokeStyle = g.color(id)
          ctx.lineWidth = hi ? 3 : 2
          ctx.beginPath()
          ctx.moveTo(a[0], a[1])
          ctx.lineTo(b[0], b[1])
          ctx.stroke()
        }
      }
      ctx.setLineDash([])
      ctx.lineCap = 'butt'
    }
    // references: one curved, dashed line per pair of pages, dim by default.
    // Its width grows with the number of links between the two (both ways);
    // the arrowheads (one or both ends) show only while one end is pointed at.
    if (refs) {
      const base = mode === 'net' ? 0.6 : 0.3
      const arrow = (tip: [number, number], cx: number, cy: number, size: number) => {
        // along the curve's end tangent, stopping short of the page's dot
        const tx = tip[0] - cx
        const ty = tip[1] - cy
        const tl = Math.hypot(tx, ty) || 1
        const ux = tx / tl
        const uy = ty / tl
        const ex = tip[0] - ux * 9
        const ey = tip[1] - uy * 9
        ctx.setLineDash([])
        ctx.fillStyle = colors.net
        ctx.beginPath()
        ctx.moveTo(ex, ey)
        ctx.lineTo(ex - ux * size - uy * size * 0.5, ey - uy * size + ux * size * 0.5)
        ctx.lineTo(ex - ux * size + uy * size * 0.5, ey - uy * size - ux * size * 0.5)
        ctx.closePath()
        ctx.fill()
        ctx.setLineDash([6, 5])
      }
      ctx.setLineDash([6, 5])
      refDrawn.current = 0
      for (const a of ids) {
        for (const b of g.links(a)) {
          if (!pos[b] || !visible.has(b) || a === b) continue
          const ab = g.linkCount(a, b)
          const ba = g.linkCount(b, a)
          // a pair linked both ways is drawn once, from the smaller id
          if (ba && b < a && visible.has(b)) continue
          const pa = S(a)
          const pb = S(b)
          if (!onScreen(pa, 3000) && !onScreen(pb, 3000)) continue
          const hi = focus === a || focus === b
          const mx = (pa[0] + pb[0]) / 2
          const my = (pa[1] + pb[1]) / 2
          const dx = pb[0] - pa[0]
          const dy = pb[1] - pa[1]
          const bend = ba ? 0.1 : 0.18
          const cx = mx - dy * bend
          const cy = my + dx * bend
          const w = refWidth(ab + ba)
          refDrawn.current++
          ctx.globalAlpha = hi ? 1 : focus ? 0.08 : base
          ctx.strokeStyle = colors.net
          ctx.lineWidth = hi ? w + 1.2 : w
          if (glow && hi) (ctx.shadowBlur = 8), (ctx.shadowColor = colors.net)
          ctx.beginPath()
          ctx.moveTo(pa[0], pa[1])
          ctx.quadraticCurveTo(cx, cy, pb[0], pb[1])
          ctx.stroke()
          ctx.shadowBlur = 0
          if (hi) {
            const size = 9 + w
            arrow(pb, cx, cy, size)
            if (ba) arrow(pa, cx, cy, size)
          }
        }
      }
      ctx.setLineDash([])
    }
    // root
    if ((mode === 'tree' || mode === 'both') && show.tree && !scope) {
      const r = S(ROOT)
      ctx.globalAlpha = 0.9
      ctx.fillStyle = ink
      ctx.beginPath()
      ctx.arc(r[0], r[1], 6, 0, Math.PI * 2)
      ctx.fill()
      ctx.font = `600 12px ${fontFam}`
      ctx.fillStyle = mut
      ctx.textAlign = 'center'
      ctx.fillText(t('map.root'), r[0], r[1] + 20)
    }
    // pages
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    const sc = Math.max(0.7, Math.min(1.6, Math.sqrt(z)))
    type Side = 'l' | 'r' | 't' | 'b'
    const labs: { id: string; p: [number, number]; r: number; sides: Side[]; text: string; font: string; alpha: number; pri: number; must: boolean }[] = []
    // mean direction of each page's shown subpages (screen space)
    const kidDir = new Map<string, [number, number]>()
    for (const id of ids) {
      const par = parOf(id)
      if (!par || !P[par] || !visible.has(par)) continue
      const a = S(par)
      const b = S(id)
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
      const v = kidDir.get(par) ?? [0, 0]
      kidDir.set(par, [v[0] + (b[0] - a[0]) / l, v[1] + (b[1] - a[1]) / l])
    }
    for (const id of ids) {
      const p = S(id)
      if (!onScreen(p)) continue
      const d = dep(id)
      const isFocus = id === focus
      const isRel = related.has(id)
      const dim = (dimOthers && !isRel) || ((mode === 'net' || !!scope) && layout.iso.has(id)) || (faded(id) && !isFocus)
      const r = (d === 0 ? 9 : d === 1 ? 7 : 5) * sc * (isFocus ? 1.35 : 1)
      const col = g.color(id)
      ctx.globalAlpha = dim ? 0.25 : 1
      if (glow && !dim) (ctx.shadowBlur = isFocus ? 18 : 8), (ctx.shadowColor = col)
      ctx.fillStyle = col
      ctx.beginPath()
      ctx.arc(p[0], p[1], r, 0, Math.PI * 2)
      ctx.fill()
      ctx.shadowBlur = 0
      if (isFocus || id === sel) {
        ctx.strokeStyle = dark ? '#fff' : ink
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(p[0], p[1], r + 3, 0, Math.PI * 2)
        ctx.stroke()
      }
      const cl = clusters.get(id)
      if (cl) {
        ctx.globalAlpha = dim ? 0.2 : 0.85
        ctx.fillStyle = bg
        ctx.strokeStyle = col
        ctx.lineWidth = 2
        const bx = p[0] - r - 4
        const by = p[1] + r + 6
        const label = '+' + cl
        ctx.font = `700 11px ${fontFam}`
        const tw = ctx.measureText(label).width + 12
        badges.current.push({ id, x: bx, y: by, w: tw, h: 18 })
        ctx.beginPath()
        ctx.roundRect(bx, by, tw, 18, 9)
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = col
        ctx.fillText(label, bx + 6, by + 9.5)
      }
      // label candidates; placed after all nodes so that they can avoid each other
      const must = isFocus || id === sel || (!!spot && spot.has(id) && spot.size <= 30) || (d === 0 && !dim)
      const want = must || isRel || d <= 1 || z >= 0.9 || ids.length <= 300
      if (!want) continue
      const full = must || z >= 2.5
      // labels point away from the parent (or from the centre): left-side pages get their label on the left
      const par = parOf(id)
      const anchor = par && P[par] && visible.has(par) ? S(par) : S(ROOT)
      // preferred sides: a page with shown subpages puts its label away from them
      const kd = kidDir.get(id)
      const out: Side = p[0] - anchor[0] < -2 ? 'l' : 'r'
      let sides: Side[]
      if (kd && Math.hypot(kd[0], kd[1]) > 0.5) {
        // lines arrive from the parent and leave towards the subpages: the free
        // sides are across that direction, on the side away from the centre
        const ux = kd[0]
        const uy = kd[1]
        const c = S(ROOT)
        if (Math.abs(ux) >= Math.abs(uy)) {
          const v: Side = p[1] < c[1] ? 't' : 'b'
          sides = [v, v === 't' ? 'b' : 't', ux > 0 ? 'l' : 'r', ux > 0 ? 'r' : 'l']
        } else {
          const h: Side = p[0] < c[0] ? 'l' : 'r'
          sides = [h, h === 'l' ? 'r' : 'l', uy > 0 ? 't' : 'b', uy > 0 ? 'b' : 't']
        }
      } else sides = [out, out === 'l' ? 'r' : 'l', 't', 'b']
      labs.push({
        id,
        p,
        r,
        sides,
        text: full ? g.title(id) : trunc(g.title(id)),
        font: `${d === 0 ? 700 : isFocus ? 700 : 500} ${d === 0 ? 15 : 13}px ${fontFam}`,
        alpha: dim ? 0.3 : focus && !isRel ? 0.45 : 1,
        pri: must ? 0 : isRel ? 1 : 2 + d,
        must,
      })
    }
    // labels by importance; one that would cover an already placed label waits for a closer zoom
    labs.sort((a, b) => a.pri - b.pri || a.p[1] - b.p[1])
    const cell = 80
    const grid = new Map<string, [number, number, number, number][]>()
    const free = (x: number, y: number, w2: number, h2: number) => {
      for (let cx = Math.floor(x / cell); cx <= Math.floor((x + w2) / cell); cx++)
        for (let cy = Math.floor(y / cell); cy <= Math.floor((y + h2) / cell); cy++)
          for (const q of grid.get(cx + ',' + cy) ?? []) if (x < q[0] + q[2] && q[0] < x + w2 && y < q[1] + q[3] && q[1] < y + h2) return false
      return true
    }
    const take = (rc: [number, number, number, number]) => {
      for (let cx = Math.floor(rc[0] / cell); cx <= Math.floor((rc[0] + rc[2]) / cell); cx++)
        for (let cy = Math.floor(rc[1] / cell); cy <= Math.floor((rc[1] + rc[3]) / cell); cy++) {
          const k = cx + ',' + cy
          ;(grid.get(k) ?? grid.set(k, []).get(k)!).push(rc)
        }
    }
    // nodes are obstacles too, so that a label never sits on another page's dot
    for (const L of labs) take([L.p[0] - L.r - 1, L.p[1] - L.r - 1, 2 * L.r + 2, 2 * L.r + 2])
    for (const b of badges.current) take([b.x, b.y, b.w, b.h])
    for (const L of labs) {
      ctx.font = L.font
      const tw = ctx.measureText(L.text).width
      const at = (sd: Side): [number, number] =>
        sd === 'l' ? [L.p[0] - L.r - 5 - tw, L.p[1]] : sd === 'r' ? [L.p[0] + L.r + 5, L.p[1]] : [L.p[0] - tw / 2, L.p[1] + (sd === 't' ? -1 : 1) * (L.r + 12)]
      let spot2: [number, number] | null = null
      for (const sd of L.sides) {
        const q = at(sd)
        if (free(q[0] - 2, q[1] - 9, tw + 4, 18)) {
          spot2 = q
          break
        }
      }
      if (!spot2) {
        if (!L.must) continue
        spot2 = at(L.sides[0])
      }
      const [x, y] = spot2
      take([x - 2, y - 9, tw + 4, 18])
      ctx.textAlign = 'left'
      ctx.globalAlpha = L.alpha
      ctx.lineWidth = 4
      ctx.strokeStyle = bg
      ctx.strokeText(L.text, x, y)
      ctx.fillStyle = ink
      ctx.fillText(L.text, x, y)
    }
    // the knife's line while it is drawn
    const kl = knifeLine.current
    if (kl && kl.length) {
      ctx.globalAlpha = 1
      ctx.strokeStyle = colors.link
      ctx.lineWidth = 2.5
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.setLineDash([8, 6])
      ctx.beginPath()
      ctx.moveTo(kl[0][0], kl[0][1])
      for (const q of kl) ctx.lineTo(q[0], q[1])
      ctx.stroke()
      ctx.setLineDash([])
      ctx.lineCap = 'butt'
      const e = kl[kl.length - 1]
      ctx.font = `16px ${fontFam}`
      ctx.fillStyle = colors.link
      ctx.fillText('✂', e[0] + 6, e[1] - 10)
    }
    ctx.globalAlpha = 1
  }
  const drawRef = useRef(draw)
  drawRef.current = draw
  const redraw = () => {
    cancelAnimationFrame(raf.current)
    raf.current = requestAnimationFrame(() => drawRef.current())
  }
  useEffect(redraw)
  const zoomRef = useRef(zoomAt)
  zoomRef.current = zoomAt
  const fitRef = useRef(fit)
  fitRef.current = fit
  const layoutKey = `${desk.full}${desk.notes}${desk.map}`
  useEffect(() => {
    touched.current = false
  }, [layoutKey])
  useEffect(() => {
    const cv = canvasRef.current
    if (!cv) return
    // A touchpad pinch comes as a wheel event with ctrlKey. Without a
    // non-passive listener the webview would zoom the whole window instead.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = cv.getBoundingClientRect()
      const k = e.ctrlKey ? 0.01 : 0.0015
      zoomRef.current(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * k))
    }
    cv.addEventListener('wheel', onWheel, { passive: false })
    return () => cv.removeEventListener('wheel', onWheel)
  }, [])
  useEffect(() => {
    const cv = canvasRef.current
    if (!cv) return
    let last = ''
    const ro = new ResizeObserver(() => {
      const k = `${cv.clientWidth}x${cv.clientHeight}`
      if (k !== last && last && !touched.current) fitRef.current()
      else redraw()
      last = k
    })
    ro.observe(cv)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ------------------------------------------------------------ interaction
  const hit = (sx: number, sy: number): string | null => {
    let best: string | null = null
    let bd = 16
    for (const id of Object.keys(pos)) {
      if (!visible.has(id)) continue
      const p = toScreen(pos[id])
      const d = Math.hypot(p[0] - sx, p[1] - sy)
      if (d < bd) (bd = d), (best = id)
    }
    return best
  }
  const pointers = useRef(new Map<number, [number, number]>())
  const drag = useRef<null | { kind: 'pan' | 'node'; id?: string; sx: number; sy: number; moved: boolean; cam: Cam; start?: Pos; pinch?: { d: number; z: number; mid: [number, number] } }>(null)

  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top] as [number, number]
  }

  const saveFree = async (p: Pos) => {
    try {
      await api.saveLayout(p)
    } catch {
      /* layout is a convenience */
    }
  }

  const onDown = (e: React.PointerEvent) => {
    // right button: the page menu (onContextMenu), no pan or click
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const [x, y] = local(e)
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, [x, y])
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      drag.current = { kind: 'pan', sx: x, sy: y, moved: true, cam: { ...cam.current }, pinch: { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: cam.current.z, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] } }
      return
    }
    if (knife) {
      knifeLine.current = [[x, y]]
      drag.current = null
      return
    }
    const id = hit(x, y)
    if (id && mode === 'free') {
      const ids = withBranch ? [id, ...g.descendants(id)] : [id]
      const start: Pos = {}
      for (const i of ids) if (layout.pos[i]) start[i] = layout.pos[i]
      drag.current = { kind: 'node', id, sx: x, sy: y, moved: false, cam: { ...cam.current }, start }
    } else drag.current = { kind: 'pan', id: id ?? undefined, sx: x, sy: y, moved: false, cam: { ...cam.current } }
  }
  const onMove = (e: React.PointerEvent) => {
    const [x, y] = local(e)
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, [x, y])
    const kp = knifeLine.current
    if (kp) {
      const last = kp[kp.length - 1]
      if (Math.hypot(x - last[0], y - last[1]) > 3) kp.push([x, y])
      redraw()
      return
    }
    const d = drag.current
    if (!d) {
      const id = hit(x, y) ?? badgeAt(x, y)
      if (id !== hover) setHover(id)
      setTip(id ? { x: x + 14, y: y + 12, text: g.title(id) } : null)
      return
    }
    if (d.pinch && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()]
      const nd = Math.hypot(a[0] - b[0], a[1] - b[1])
      const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      const z = Math.max(zMin.current, Math.min(6, (d.pinch.z * nd) / Math.max(1, d.pinch.d)))
      const { w, h } = size()
      // keep the world point under the original midpoint under the current midpoint
      const wx = (d.pinch.mid[0] - w / 2) / d.cam.z + d.cam.x
      const wy = (d.pinch.mid[1] - h / 2) / d.cam.z + d.cam.y
      cam.current = { z, x: wx - (mid[0] - w / 2) / z, y: wy - (mid[1] - h / 2) / z }
      redraw()
      return
    }
    if (!d.moved && Math.hypot(x - d.sx, y - d.sy) < 5) return
    d.moved = true
    touched.current = true
    if (d.kind === 'node' && d.start) {
      const dx = (x - d.sx) / cam.current.z
      const dy = (y - d.sy) / cam.current.z
      const next: Pos = { ...(freePos ?? {}) }
      for (const [i, p] of Object.entries(d.start)) next[i] = [p[0] + dx, p[1] + dy]
      setFreePos(next)
    } else {
      cam.current = { ...d.cam, x: d.cam.x - (x - d.sx) / d.cam.z, y: d.cam.y - (y - d.sy) / d.cam.z }
      redraw()
    }
  }
  const onUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId)
    if (knifeLine.current) {
      const path = knifeLine.current
      knifeLine.current = null
      cutAcross(path)
      redraw()
      return
    }
    const d = drag.current
    if (pointers.current.size > 0) return
    drag.current = null
    if (!d) return
    if (d.kind === 'node' && d.moved) {
      // store every position so new pages never move the others
      const full: Pos = { ...layout.pos, ...(freePos ?? {}) }
      setFreePos(full)
      saveFree(full)
      return
    }
    if (d.moved) return
    const [x, y] = local(e)
    const bd = badgeAt(x, y)
    if (bd && !mapPick) {
      openBadge(bd)
      return
    }
    const id = hit(x, y)
    if (mapPick) {
      if (id) {
        setState({ mapPick: null })
        createFromDialog(mapPick.name, id, mapPick.origin as any)
      }
      return
    }
    if (scopePick) {
      if (id) {
        setScopePick(false)
        setDesk({ scope: id })
      }
      return
    }
    if (id && clusters.has(id) && large) setExpanded((s) => new Set([...s, id]))
    // a click opens the page in the notes (left half) at once; the map stays as it was
    setSel(null)
    if (id) openOnly(id)
  }

  // test hook (development builds and e2e only): screen position of a page by title
  useEffect(() => {
    if (!(import.meta as any).env?.DEV && !(window as any).__mkE2E) return
    ;(window as any).__mkMap = {
      at: (title: string) => {
        const id = g.byTitle(title)
        if (!id || !pos[id]) return null
        const r = canvasRef.current!.getBoundingClientRect()
        const p = toScreen(pos[id])
        return [p[0] + r.left, p[1] + r.top]
      },
      /** number of reference lines drawn in the last frame */
      refs: () => refDrawn.current,
      /** average time of one full frame in ms over n frames */
      bench: (n = 60) => {
        const t = performance.now()
        for (let i = 0; i < n; i++) drawRef.current()
        return (performance.now() - t) / n
      },
    }
  })

  /** The knife: every hierarchy line the stroke crosses hides the branch below the crossing. */
  const badgeAt = (x: number, y: number) => badges.current.find((b) => x >= b.x - 3 && x <= b.x + b.w + 3 && y >= b.y - 3 && y <= b.y + b.h + 3)?.id ?? null
  /** "+n" clicked: the hidden pages under that page come back (knife cuts below it are undone, levels and tags let its branch through) */
  const openBadge = (id: string) => {
    if (large && !scope && !filter.cut.length && !filter.level && !filter.tags.length) {
      setExpanded((s) => new Set([...s, id]))
      return
    }
    const cut = filter.cut.filter((c) => c !== id && !chainOf(g, c, scope).includes(id))
    const open = filter.level || filter.tags.length ? [...new Set([...filter.open, id])] : filter.open
    setFilter({ cut, open })
    if (large) setExpanded((s) => new Set([...s, id]))
  }
  const cutAcross = (path: [number, number][]) => {
    if (path.length < 2 || !show.tree) return
    const segs: [[number, number], [number, number]][] = []
    for (let i = 1; i < path.length; i++) segs.push([path[i - 1], path[i]])
    const hitIds: string[] = []
    for (const id of Object.keys(pos)) {
      if (!visible.has(id)) continue
      const par = parOf(id)
      let from: [number, number] | null = null
      if (par && visible.has(par) && pos[par]) from = toScreen(pos[par])
      else if (!par && !scope && mode !== 'free' && mode !== 'net') from = toScreen([0, 0])
      if (!from) continue
      const to = toScreen(pos[id])
      if (segs.some(([a, b]) => segCross(a, b, from!, to))) hitIds.push(id)
    }
    if (!hitIds.length) return
    // keep only the highest cut of each branch
    const set = new Set([...filter.cut, ...hitIds])
    const cut = [...set].filter((id) => !chainOf(g, id, scope).some((x) => set.has(x) && x !== id))
    setFilter({ cut })
    const prev = filter.cut
    const names = hitIds.filter((id) => cut.includes(id)).map((id) => g.title(id))
    toast(t('map.cutDone', { name: names.join(', ') }), { label: t('common.undo'), run: () => setFilter({ cut: prev }) })
  }
  const tags = useMemo(() => (panel ? allTags(g) : []), [panel, g])
  const nActive = activeCount(filter)
  const toggleIn = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  const templates = desk.mapTemplates ?? []
  const findGo = () => {
    const first = spot && [...spot][0]
    if (first) {
      setSel(first)
      centerOn(first)
    }
  }

  const counts = sel && g.has(sel) ? { c: g.kids(sel).length, p: g.parents(sel).length, o: g.links(sel).length, i: (back.get(sel) ?? []).length } : null

  const setMode = (m: Mode) => {
    setSettings({ mapMode: m })
    fitted.current = ''
  }
  const setLines = (k: 'h' | 's' | 'l') => setSettings({ mapLines: { ...lines, [k]: !lines[k] } })

  return (
    <div className="view v-map">
      <div className="map" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: knife ? 'crosshair' : hover ? 'pointer' : 'grab' }}
          role="img"
          aria-label={t('tabs.map')}
          tabIndex={0}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={(e) => {
            pointers.current.delete(e.pointerId)
            drag.current = null
          }}
          onPointerLeave={() => {
            setHover(null)
            setTip(null)
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            if (mapPick || knife || scopePick) return
            const [x, y] = local(e)
            const id = hit(x, y)
            setMenu(id ? { x: e.clientX, y: e.clientY, id, parent: g.primary(id) } : null)
          }}
          onKeyDown={(e) => {
            const c = cam.current
            const step = 60 / c.z
            if (e.key === '+' || e.key === '=') zoomAt(size().w / 2, size().h / 2, 1.25)
            else if (e.key === '-') zoomAt(size().w / 2, size().h / 2, 0.8)
            else if (e.key === '0') fit()
            else if (e.key === 'ArrowLeft') (cam.current = { ...c, x: c.x - step }), redraw()
            else if (e.key === 'ArrowRight') (cam.current = { ...c, x: c.x + step }), redraw()
            else if (e.key === 'ArrowUp') (cam.current = { ...c, y: c.y - step }), redraw()
            else if (e.key === 'ArrowDown') (cam.current = { ...c, y: c.y + step }), redraw()
            else if (e.key === 'Escape') knife ? setKnife(false) : scopePick ? setScopePick(false) : setSel(null)
            else return
            e.preventDefault()
            setCamVer((v) => v + 1)
          }}
        />
        {tip && !drag.current && (
          <div className="maptip" style={{ left: tip.x, top: tip.y }}>
            {tip.text}
          </div>
        )}
        <div className="ctl">
          {mapPick ? (
            <div className="pban">
              <span>{t('newPage.pickOnMap', { name: mapPick.name })}</span>
              <button
                className="btn ghost"
                onClick={() => {
                  setState({ mapPick: null })
                  createFromDialog(mapPick.name, null, mapPick.origin as any)
                }}
              >
                {t('newPage.topLevel')}
              </button>
              <button className="btn ghost" onClick={() => setState({ mapPick: null })}>
                {t('common.cancel')}
              </button>
            </div>
          ) : (
            <>
              {!flags && <div className="seg" role="group" aria-label={t('map.modes')}>
                {MODES.map((m) => (
                  <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
                    {t('map.' + m)}
                  </button>
                ))}
              </div>}
              {mode === 'free' && (
                <>
                  {!flags && <div className="seg" role="group" aria-label={t('map.lines')}>
                    {(['h', 's', 'l'] as const).map((k) => (
                      <button key={k} aria-pressed={lines[k]} onClick={() => setLines(k)}>
                        {t('map.line' + k.toUpperCase())}
                      </button>
                    ))}
                  </div>}
                  <div className="seg">
                    <button aria-pressed={withBranch} onClick={() => setWithBranch((v) => !v)}>
                      {t('map.withBranch')}
                    </button>
                    <button
                      onClick={async () => {
                        setFreePos({})
                        await saveFree({})
                        fitted.current = ''
                      }}
                    >
                      {t('map.reset')}
                    </button>
                  </div>
                </>
              )}
              {mode !== 'free' && (
                <div className="seg">
                  <button
                    onClick={() => {
                      shapeCache.clear()
                      setLayoutVer((v) => v + 1)
                      fitted.current = ''
                    }}
                  >
                    {t('map.relayout')}
                  </button>
                </div>
              )}
              <button className={'btn mfbtn' + (nActive ? ' on' : '')} aria-expanded={panel} onClick={() => setPanel((v) => !v)}>
                {nActive ? t('map.filtersN', { n: nActive }) : t('map.filters')}
              </button>
              {scopeId && (
                <span className="mscope">
                  <span className="dot" style={{ background: g.color(scopeId) }} />
                  <span className="mst">{t('map.scoped', { name: g.title(scopeId) })}</span>
                  <button aria-label={t('map.unscope')} title={t('map.unscope')} onClick={() => setDesk({ scope: null })}>
                    ×
                  </button>
                </span>
              )}
              {!narrow && (
                <button className="btn mapnew" onClick={() => newPageDialog('map')}>
                  {t('map.newPage')}
                </button>
              )}
            </>
          )}
          <div className="seg zb" role="group">
            <button aria-label={t('map.zoomIn')} title={t('map.zoomIn')} onClick={() => zoomAt(size().w / 2, size().h / 2, 1.3)}>
              +
            </button>
            <button aria-label={t('map.zoomOut')} title={t('map.zoomOut')} onClick={() => zoomAt(size().w / 2, size().h / 2, 1 / 1.3)}>
              −
            </button>
            <button data-k="map.center" aria-label={t('map.center')} title={t('map.center')} onClick={fit}>
              ◎
            </button>
          </div>
          {flags && (
            <div className="seg dtools" role="group">
              <button
                aria-label={desk.full === 'map' ? t('desk.unfull') : t('desk.full', { name: t('desk.map') })}
                title={desk.full === 'map' ? t('desk.unfull') : t('desk.full', { name: t('desk.map') })}
                onClick={() => fullPane('map')}
              >
                <Icon n={desk.full === 'map' ? 'unfull' : 'full'} />
              </button>
              <button aria-label={t('desk.close', { name: t('desk.map') })} title={t('desk.close', { name: t('desk.map') })} onClick={() => closeDeskPane('map')}>
                <Icon n="x" />
              </button>
            </div>
          )}
        </div>
        {knife && (
          <div className="pban mknife">
            <span>{show.tree ? t('map.knifeHint') : t('map.knifeNoTree')}</span>
            <button className="btn" onClick={() => setKnife(false)}>
              {t('map.knifeDone')}
            </button>
          </div>
        )}
        {scopePick && (
          <div className="pban mknife">
            <span>{t('map.scopePickHint')}</span>
            <button className="btn ghost" onClick={() => setScopePick(false)}>
              {t('common.cancel')}
            </button>
          </div>
        )}
        {menu && g.has(menu.id) && (
          <RowMenu
            m={menu}
            onClose={() => setMenu(null)}
            extra={[
              ...(flags && menu.id !== scopeId ? [{ label: t('map.scopeHere'), run: () => setDesk({ scope: menu.id }) }] : []),
              { label: t('map.near'), run: () => setState({ query: `near:"${g.title(menu.id)}"~2`, view: 'search' }) },
            ]}
          />
        )}
        {panel && !knife && (
          <div className="mfilter" role="dialog" aria-label={t('map.filters')}>
            <div className="mh">
              <b>{t('map.filters')}</b>
              <button className="ib" aria-label={t('common.close')} onClick={() => setPanel(false)}>
                ×
              </button>
            </div>
            <label className="mfl">{t('map.find')}</label>
            <input
              className="mfind"
              value={query}
              placeholder={t('map.findPh')}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && findGo()}
            />
            {query.trim() && spot && <div className="note-s">{t('search.hits', { n: spot.size })}</div>}
            <label className="mfl">{t('map.level')}</label>
            <div className="seg">
              {[1, 2, 3, 4].map((n) => (
                <button key={n} aria-pressed={filter.level === n} onClick={() => setFilter({ level: n, open: [] })}>
                  {n === 1 ? '1' : '1–' + n}
                </button>
              ))}
              <button aria-pressed={!filter.level} onClick={() => setFilter({ level: null, open: [] })}>
                {t('map.levelAll')}
              </button>
            </div>
            {flags && (
              <>
                <label className="mfl">{t('map.oneBranch')}</label>
                <div className="mfrow">
                  <button
                    className="btn"
                    onClick={() => {
                      setScopePick(true)
                      setPanel(false)
                    }}
                  >
                    {t('map.scopePick')}
                  </button>
                  {scopeId && (
                    <button className="btn ghost" onClick={() => setDesk({ scope: null })}>
                      {t('map.unscope')}
                    </button>
                  )}
                </div>
              </>
            )}
            {!scope && (
              <>
                <label className="mfl">{t('map.branches')}</label>
                <div className="chips">
                  {g.top().map((tp) => (
                    <button key={tp} className="chip" aria-pressed={filter.branches.includes(tp)} onClick={() => setFilter({ branches: toggleIn(filter.branches, tp) })}>
                      <span className="dot" style={{ background: g.color(tp) }} />
                      {g.title(tp)}
                    </button>
                  ))}
                </div>
              </>
            )}
            <label className="mfl">{t('map.tags')}</label>
            <div className="chips">
              {tags.length ? (
                tags.slice(0, 40).map((tg) => (
                  <button key={tg} className="chip" aria-pressed={filter.tags.includes(tg)} onClick={() => setFilter({ tags: toggleIn(filter.tags, tg) })}>
                    #{tg}
                  </button>
                ))
              ) : (
                <span className="note-s">{t('map.noTags')}</span>
              )}
            </div>
            <label className="mfl">{t('map.modified')}</label>
            <div className="seg">
              {([null, 7, 30, 365] as const).map((n) => (
                <button key={String(n)} aria-pressed={filter.days === n} onClick={() => setFilter({ days: n })}>
                  {n ? t('map.days' + n) : t('map.off')}
                </button>
              ))}
            </div>
            <label className="mfl">{t('map.linesHide')}</label>
            <div className="seg">
              {(['tree', 'shared', 'refs'] as const).map((k) => (
                <button key={k} aria-pressed={!filter.hide[k]} onClick={() => setFilter({ hide: { ...filter.hide, [k]: !filter.hide[k] } })}>
                  {t(k === 'tree' ? 'map.lineH' : k === 'shared' ? 'map.lineS' : 'map.lineL')}
                </button>
              ))}
            </div>
            <div className="mfrow">
              <button
                className="btn"
                onClick={() => {
                  setKnife(true)
                  setPanel(false)
                }}
              >
                {t('map.knife')}
              </button>
            </div>
            {filter.cut.length > 0 && (
              <>
                <label className="mfl">{t('map.cutList')}</label>
                <div className="chips">
                  {filter.cut.map((id) => (
                    <span key={id} className="chip">
                      <span className="dot" style={{ background: g.has(id) ? g.color(id) : 'var(--mut)' }} />
                      {g.has(id) ? g.title(id) : '?'}
                      <button aria-label={t('map.restore')} title={t('map.restore')} onClick={() => setFilter({ cut: filter.cut.filter((x) => x !== id) })}>
                        ×
                      </button>
                    </span>
                  ))}
                  <button className="btn ghost" onClick={() => setFilter({ cut: [] })}>
                    {t('map.restoreAll')}
                  </button>
                </div>
              </>
            )}
            <label className="mfl">{t('map.templates')}</label>
            <div className="chips">
              {templates.length ? (
                templates.map((tp, i) => (
                  <span key={tp.name + i} className="chip">
                    <button className="chipmain" onClick={() => setDesk({ mapFilter: normFilter(tp.f) })}>
                      {tp.name}
                    </button>
                    <button aria-label={t('common.delete')} title={t('common.delete')} onClick={() => setDesk({ mapTemplates: templates.filter((_, j) => j !== i) })}>
                      ×
                    </button>
                  </span>
                ))
              ) : (
                <span className="note-s">{t('map.noTemplates')}</span>
              )}
            </div>
            <form
              className="mfrow"
              onSubmit={(e) => {
                e.preventDefault()
                const name = tplName.trim()
                if (!name) return
                setDesk({ mapTemplates: [...templates.filter((x) => x.name !== name), { name, f: filter }] })
                setTplName('')
              }}
            >
              <input className="mfind" value={tplName} placeholder={t('map.templateName')} aria-label={t('map.templateName')} onChange={(e) => setTplName(e.target.value)} />
              <button className="btn" type="submit" disabled={!tplName.trim()}>
                {t('map.saveTemplate')}
              </button>
            </form>
            {nActive > 0 && (
              <div className="mfrow">
                <button className="btn ghost" onClick={() => setDesk({ mapFilter: null })}>
                  {t('map.clear')}
                </button>
              </div>
            )}
          </div>
        )}
        {large && !mapPick && (
          <div className="pban" style={{ position: 'absolute', top: 64, left: 10, zIndex: 3, fontSize: 13 }}>
            {t('map.large')}
          </div>
        )}
        {desk.legend === false ? (
          <button className="legbtn" aria-label={t('map.legendShow')} title={t('map.legendShow')} aria-hidden={narrow} onClick={() => setDesk({ legend: true })}>
            ?
          </button>
        ) : (
        <div className="legend" aria-hidden={narrow}>
          <button className="ib legx" aria-label={t('map.legendHide')} title={t('map.legendHide')} onClick={() => setDesk({ legend: false })}>
            ×
          </button>
          {show.tree && (
            <div>
              <i style={{ width: 12, marginRight: 3, borderTop: `1px solid ${colors.branch[0]}` }} />
              <i style={{ width: 16, borderTop: `6px solid ${colors.branch[0]}`, borderRadius: 3 }} />
              {t('map.legendChild')}
            </div>
          )}
          {show.shared && (
            <div>
              <i style={{ borderTop: `3px dotted ${colors.branch[1]}` }} />
              {t('map.legendShared')}
            </div>
          )}
          {show.refs && (
            <div>
              <i style={{ borderTop: `2px dashed ${colors.net}` }} />
              {t('map.legendLink')}
            </div>
          )}
          {mode === 'free' && <div className="note-s">{t('map.dragHint')}</div>}
          {large && <div className="note-s">{t('map.cluster', { n: '…' })}</div>}
        </div>
        )}
        {sel && g.has(sel) && counts && !mapPick && (
          <div className="info" role="dialog" aria-label={g.title(sel)}>
            <div className="mh" style={{ marginBottom: 0 }}>
              <div className="note-s">{g.path(sel).map((a) => g.title(a)).join(' › ') || t('map.root')}</div>
              <button className="ib" aria-label={t('common.close')} onClick={() => setSel(null)}>
                ×
              </button>
            </div>
            <h3>
              <span className="dot" style={{ background: g.color(sel), marginRight: 8 }} />
              {g.title(sel)}
            </h3>
            <div className="note-s">{t('map.counts', counts)}</div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
              <button className="btn" onClick={() => openOnly(sel)}>
                {t('common.open')}
              </button>
              <button className="btn ghost" onClick={() => setState({ query: `near:"${g.title(sel)}"~2`, view: 'search' })}>
                {t('map.near')}
              </button>
              {flags && sel !== scopeId && (
                <button className="btn ghost" onClick={() => setDesk({ scope: sel })}>
                  {t('map.scopeHere')}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export { getState }
