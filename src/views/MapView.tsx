// The map: a Canvas 2D renderer with its own camera, deterministic layouts
// (src/map/layout.ts) and the highlighting rules of the spec.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStore, setState, getState } from '../state/store'
import { G, PALETTE } from '../state/graph'
import { useT } from '../i18n'
import { api } from '../api'
import { openOnly, setSettings, createFromDialog, newPageDialog } from '../state/actions'
import { radial, network, placeNew, primaryKids, branchScope, branchRadial, type Pos } from '../map/layout'
import { mapFlags, fullPane, closeDeskPane, setDesk } from '../state/desk'
import { Icon } from '../components/Icon'

type Mode = 'tree' | 'both' | 'net' | 'free'
const MODES: Mode[] = ['tree', 'both', 'net', 'free']
const LARGE = 1500
const ROOT = '\u0000root'

/** Layouts kept between visits so that new pages do not move the others. */
const cache: Partial<Record<Mode, { vault: string; pos: Pos; iso: Set<string> }>> = {}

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
  const show = flags
    ? { tree: flags.hier, shared: flags.hier, refs: flags.net }
    : {
        tree: mode === 'tree' || mode === 'both' || (mode === 'free' && lines.h),
        shared: mode === 'tree' || mode === 'both' || (mode === 'free' && lines.s),
        refs: mode === 'both' || mode === 'net' || (mode === 'free' && lines.l),
      }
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
  const visible = useMemo(() => {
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

  // hidden descendants per visible page (cluster bubbles)
  const clusters = useMemo(() => {
    const m = new Map<string, number>()
    if (!large || scope) return m
    for (const id of visible) {
      let n = 0
      const st = primaryKids(g, id).filter((k) => !visible.has(k))
      const seen = new Set<string>()
      while (st.length && n < 100000) {
        const x = st.pop()!
        if (seen.has(x)) continue
        seen.add(x)
        n++
        st.push(...primaryKids(g, x))
      }
      if (n) m.set(id, n)
    }
    return m
  }, [large, visible, g, scope])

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

  const layout = useMemo(() => {
    const ids = [...visible]
    if (scope && mode !== 'free') {
      if (mode === 'net') return { pos: network(g, ids).pos, iso: scope.outside }
      return { pos: branchRadial(g, scope, back), iso: scope.outside }
    }
    if (mode === 'free') {
      const base = cache.tree?.vault === vault ? cache.tree.pos : radial(g)
      const p: Pos = {}
      for (const id of ids) {
        const v = freePos?.[id] ?? base[id]
        if (v) p[id] = v
      }
      return { pos: placeNew(g, p, ids), iso: scope ? scope.outside : new Set<string>() }
    }
    const key: Mode = mode === 'both' ? 'tree' : mode
    const c = cache[key]
    // Reuse the old positions only when a few pages are new. If the layout was
    // made before the pages had loaded (e.g. right after opening a folder),
    // nearly everything would be "new" and pile up around the centre.
    const missing = c ? ids.reduce((n, id) => n + (c.pos[id] ? 0 : 1), 0) : 0
    if (c && c.vault === vault && !large && Object.keys(c.pos).length > 0 && missing <= Math.max(3, ids.length / 10)) {
      // keep old positions; new pages beside their parent
      const keep: Pos = {}
      for (const id of ids) if (c.pos[id]) keep[id] = c.pos[id]
      const pos = placeNew(g, keep, ids)
      c.pos = { ...c.pos, ...pos }
      return { pos, iso: c.iso }
    }
    const r = key === 'net' ? network(g, ids) : { pos: radial(g), isolated: new Set<string>() }
    cache[key] = { vault, pos: r.pos, iso: r.isolated }
    return { pos: r.pos, iso: r.isolated }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, g, visible, vault, freePos, layoutVer, large, scope, back])

  const pos = layout.pos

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
  const zoomAt = (sx: number, sy: number, f: number) => {
    touched.current = true
    const c = cam.current
    const [wx, wy] = toWorld(sx, sy)
    const z = Math.max(0.4, Math.min(6, c.z * f))
    const { w, h } = size()
    cam.current = { z, x: wx - (sx - w / 2) / z, y: wy - (sy - h / 2) / z }
    redraw()
  }
  const fit = useCallback(() => {
    const ps = Object.values(pos)
    if (!ps.length) return
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity
    for (const [x, y] of ps) (x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y))
    const { w, h } = size()
    const z = Math.max(0.4, Math.min(6, Math.min(w / (x1 - x0 + 220), h / (y1 - y0 + 160))))
    cam.current = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z }
    redraw()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos])
  const centerOn = (id: string) => {
    const p = pos[id]
    if (!p) return
    cam.current = { ...cam.current, x: p[0], y: p[1], z: Math.max(cam.current.z, 1) }
    redraw()
  }

  const fitted = useRef('')
  useEffect(() => {
    const k = mode + vault + (scopeId ?? '')
    if (fitted.current !== k && Object.keys(pos).length) {
      fitted.current = k
      fit()
    }
  }, [pos, mode, vault, fit])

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
    const S = (id: string) => (id === ROOT ? toScreen([0, 0]) : toScreen(pos[id]))
    const onScreen = (p: [number, number], m = 60) => p[0] > -m && p[0] < w + m && p[1] > -m && p[1] < h + m
    const glow = dark && ids.length < 2500

    // hierarchy lines (primary): solid, branch colour, thicker near the root
    // in a branch, depths count from the branch and each page hangs under its parent nearest the branch root
    const dep = (id: string) => (scope ? (scope.depth.get(id) ?? 3) : g.depth(id))
    const parOf = (id: string) => (scope ? scope.parent.get(id) ?? null : g.primary(id))
    if (tree) {
      if (mode !== 'free' && !scope) {
        for (const tp of g.top()) {
          if (!pos[tp]) continue
          const a = S(ROOT)
          const b = S(tp)
          const hi = pathEdges.has(ROOT + '>' + tp)
          ctx.globalAlpha = focus && !hi ? 0.18 : 0.9
          ctx.strokeStyle = g.color(tp)
          ctx.lineWidth = (hi ? 2 : 1) * 3.5
          ctx.beginPath()
          ctx.moveTo(a[0], a[1])
          ctx.lineTo(b[0], b[1])
          ctx.stroke()
        }
      }
      for (const id of ids) {
        const par = parOf(id)
        if (!par || !pos[par] || !visible.has(par)) continue
        const a = S(par)
        const b = S(id)
        if (!onScreen(a, 2000) && !onScreen(b, 2000)) continue
        const d = dep(id)
        const hi = pathEdges.has(par + '>' + id)
        ctx.globalAlpha = focus && !hi ? 0.15 : 0.85
        ctx.strokeStyle = g.color(id)
        ctx.lineWidth = Math.max(1, 3.2 - d * 0.7) * (hi ? 2 : 1)
        if (glow && hi) (ctx.shadowBlur = 10), (ctx.shadowColor = g.color(id))
        ctx.beginPath()
        ctx.moveTo(a[0], a[1])
        ctx.lineTo(b[0], b[1])
        ctx.stroke()
        ctx.shadowBlur = 0
      }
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
    // references: curved, dashed, own colour, dim by default
    if (refs) {
      const base = mode === 'net' ? 0.6 : 0.3
      ctx.setLineDash([6, 5])
      for (const a of ids) {
        for (const b of g.links(a)) {
          if (!pos[b] || !visible.has(b) || a === b) continue
          const pa = S(a)
          const pb = S(b)
          if (!onScreen(pa, 3000) && !onScreen(pb, 3000)) continue
          const hi = focus === a || focus === b
          const mx = (pa[0] + pb[0]) / 2
          const my = (pa[1] + pb[1]) / 2
          const dx = pb[0] - pa[0]
          const dy = pb[1] - pa[1]
          const cx = mx - dy * 0.18
          const cy = my + dx * 0.18
          ctx.globalAlpha = hi ? 1 : focus ? 0.08 : base
          ctx.strokeStyle = colors.net
          ctx.lineWidth = hi ? 2.2 : 1
          if (glow && hi) (ctx.shadowBlur = 8), (ctx.shadowColor = colors.net)
          ctx.beginPath()
          ctx.moveTo(pa[0], pa[1])
          ctx.quadraticCurveTo(cx, cy, pb[0], pb[1])
          ctx.stroke()
          ctx.shadowBlur = 0
          if (hi) {
            // arrow at the target, along the curve's end tangent
            const tx = pb[0] - cx
            const ty = pb[1] - cy
            const tl = Math.hypot(tx, ty) || 1
            const ux = tx / tl
            const uy = ty / tl
            const r = 9
            const ex = pb[0] - ux * r
            const ey = pb[1] - uy * r
            ctx.setLineDash([])
            ctx.fillStyle = colors.net
            ctx.beginPath()
            ctx.moveTo(ex, ey)
            ctx.lineTo(ex - ux * 10 - uy * 5, ey - uy * 10 + ux * 5)
            ctx.lineTo(ex - ux * 10 + uy * 5, ey - uy * 10 - ux * 5)
            ctx.closePath()
            ctx.fill()
            ctx.setLineDash([6, 5])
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
    for (const id of ids) {
      const p = S(id)
      if (!onScreen(p)) continue
      const d = dep(id)
      const isFocus = id === focus
      const isRel = related.has(id)
      const dim = (dimOthers && !isRel) || ((mode === 'net' || !!scope) && layout.iso.has(id))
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
        const label = String(cl)
        ctx.font = `700 11px ${fontFam}`
        const tw = ctx.measureText(label).width + 12
        ctx.beginPath()
        ctx.roundRect(bx, by, tw, 18, 9)
        ctx.fill()
        ctx.stroke()
        ctx.fillStyle = col
        ctx.fillText(label, bx + 6, by + 9.5)
      }
      // labels: important pages always, others when zoomed in or highlighted
      const show = isFocus || isRel || d <= 1 || z >= 1.15 || id === sel || ids.length <= 80
      if (!show) continue
      const full = isFocus || id === sel || z >= 2.5
      const text = full ? g.title(id) : trunc(g.title(id))
      ctx.font = `${d === 0 ? 700 : isFocus ? 700 : 500} ${d === 0 ? 15 : 13}px ${fontFam}`
      ctx.globalAlpha = dim ? 0.3 : focus && !isRel ? 0.45 : 1
      ctx.lineWidth = 4
      ctx.strokeStyle = bg
      ctx.strokeText(text, p[0] + r + 5, p[1])
      ctx.fillStyle = ink
      ctx.fillText(text, p[0] + r + 5, p[1])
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
    const [x, y] = local(e)
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, [x, y])
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      drag.current = { kind: 'pan', sx: x, sy: y, moved: true, cam: { ...cam.current }, pinch: { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: cam.current.z, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] } }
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
    const d = drag.current
    if (!d) {
      const id = hit(x, y)
      if (id !== hover) setHover(id)
      setTip(id ? { x: x + 14, y: y + 12, text: g.title(id) } : null)
      return
    }
    if (d.pinch && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()]
      const nd = Math.hypot(a[0] - b[0], a[1] - b[1])
      const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
      const z = Math.max(0.4, Math.min(6, (d.pinch.z * nd) / Math.max(1, d.pinch.d)))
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
    const id = hit(x, y)
    if (mapPick) {
      if (id) {
        setState({ mapPick: null })
        createFromDialog(mapPick.name, id, mapPick.origin as any)
      }
      return
    }
    if (id && clusters.has(id) && large) setExpanded((s) => new Set([...s, id]))
    setSel(id)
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
      /** average time of one full frame in ms over n frames */
      bench: (n = 60) => {
        const t = performance.now()
        for (let i = 0; i < n; i++) drawRef.current()
        return (performance.now() - t) / n
      },
    }
  })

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
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: hover ? 'pointer' : 'grab' }}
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
          onDoubleClick={(e) => {
            const [x, y] = local(e)
            const id = hit(x, y)
            if (id) openOnly(id)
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
            else if (e.key === 'Escape') setSel(null)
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
                      delete cache[mode === 'both' ? 'tree' : mode]
                      setLayoutVer((v) => v + 1)
                      fitted.current = ''
                    }}
                  >
                    {t('map.relayout')}
                  </button>
                </div>
              )}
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
            <button aria-label={t('map.center')} title={t('map.center')} onClick={fit}>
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
        {large && !mapPick && (
          <div className="pban" style={{ position: 'absolute', top: 64, left: 10, zIndex: 3, fontSize: 13 }}>
            {t('map.large')}
          </div>
        )}
        <div className="legend" aria-hidden={narrow}>
          {show.tree && (
            <div>
              <i style={{ borderTop: `3px solid ${colors.branch[0]}` }} />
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
