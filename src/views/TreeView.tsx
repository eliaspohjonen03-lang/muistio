import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore, setState, getState } from '../state/store'
import { G } from '../state/graph'
import { useT } from '../i18n'
import { openOnly, deletePage, newAt, newPageDialog, createFromDialog } from '../state/actions'
import { flatten, gapTarget, gapLevels, startRowDrag, clickSuppressed, longPress, RowMenu, type MenuState, type FlatRow } from '../components/TreeKit'

const STEP = 18

function Hl({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>
  const i = text.toLowerCase().indexOf(q)
  if (i < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  )
}

/** Placement of a new page: drag the card to a gap, or tap a gap. */
function Placement({ g, rows, name, origin }: { g: G; rows: FlatRow[]; name: string; origin: string }) {
  const t = useT()
  const listRef = useRef<HTMLDivElement>(null)
  const [hot, setHot] = useState<{ i: number; level: number } | null>(null)
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null)
  const place = (i: number, level: number) => {
    const { parent, before } = gapTarget(g, rows, i, level)
    setState({ treePlace: null })
    createFromDialog(name, parent, origin as any, before)
  }
  const nearest = (x: number, y: number) => {
    const el = listRef.current
    if (!el) return null
    const gaps = Array.from(el.querySelectorAll<HTMLElement>('.pz'))
    let best: { i: number; d: number; el: HTMLElement } | null = null
    for (const z of gaps) {
      const r = z.getBoundingClientRect()
      const d = Math.abs(r.top + r.height / 2 - y)
      if (!best || d < best.d) best = { i: Number(z.dataset.i), d, el: z }
    }
    if (!best) return null
    const [lo, hi] = gapLevels(rows, best.i)
    const left = el.getBoundingClientRect().left
    const level = Math.max(lo, Math.min(hi, Math.round((x - left - 20) / STEP)))
    return { i: best.i, level }
  }
  return (
    <>
      <div className="pban stick" role="status">
        <span>{t('newPage.placeInTree', { name })}</span>
        <span className="grow" />
        <button className="btn ghost" onClick={() => setState({ treePlace: null })}>
          {t('common.cancel')}
        </button>
      </div>
      <div
        className="pchip"
        role="button"
        tabIndex={0}
        onPointerDown={(e) => {
          e.preventDefault()
          ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
          setGhost({ x: e.clientX, y: e.clientY })
        }}
        onPointerMove={(e) => {
          if (!ghost) return
          setGhost({ x: e.clientX, y: e.clientY })
          setHot(nearest(e.clientX, e.clientY))
          const sc = listRef.current?.closest('.view')
          if (sc) {
            const r = sc.getBoundingClientRect()
            if (e.clientY > r.bottom - 50) sc.scrollBy(0, 12)
            else if (e.clientY < r.top + 50) sc.scrollBy(0, -12)
          }
        }}
        onPointerUp={() => {
          setGhost(null)
          if (hot) place(hot.i, hot.level)
        }}
        onPointerCancel={() => {
          setGhost(null)
          setHot(null)
        }}
      >
        {name}
      </div>
      {ghost && (
        <div className="pghost" style={{ left: ghost.x + 10, top: ghost.y + 10 }}>
          {name}
        </div>
      )}
      <div ref={listRef} className="tree">
        {[-1, ...rows.map((_, i) => i)].map((i) => {
          const r = i >= 0 ? rows[i] : null
          const b = rows[i + 1]
          const defLevel = b ? b.depth : 0
          const lv = hot && hot.i === i ? hot.level : defLevel
          return (
            <div key={i}>
              {r && (
                <div className="pr" style={{ ['--d' as any]: r.depth }}>
                  <span className="dot" style={{ background: g.color(r.id) }} />
                  {g.title(r.id)}
                </div>
              )}
              <button className={'pz' + (hot && hot.i === i ? ' hot' : '')} data-i={i} style={{ ['--d' as any]: lv }} onClick={() => place(i, defLevel)} aria-label={t('newPage.here')}>
                <span>{t('newPage.here')}</span>
              </button>
            </div>
          )
        })}
      </div>
    </>
  )
}

export function TreeView() {
  const t = useT()
  const gv = useStore((s) => s.graph)
  const theme = useStore((s) => s.theme)
  const fresh = useStore((s) => s.freshId)
  const place = useStore((s) => s.treePlace)
  const narrow = useStore((s) => s.narrow)
  const g = useMemo(() => new G(gv, theme), [gv, theme])
  const [q, setQ] = useState('')
  const [manual, setManual] = useState<Record<string, boolean>>({})
  const [menu, setMenu] = useState<MenuState | null>(null)
  const ql = q.trim().toLowerCase()

  // filter: matches plus their parents stay visible, all expanded
  const { visible, matches } = useMemo(() => {
    if (!ql) return { visible: null as Set<string> | null, matches: new Set<string>() }
    const m = new Set(g.all().filter((id) => g.title(id).toLowerCase().includes(ql)))
    const v = new Set(m)
    for (const id of m) for (const a of g.ancestorsAll(id)) v.add(a)
    return { visible: v, matches: m }
  }, [g, ql])

  const freshAnc = useMemo(() => (fresh ? g.ancestorsAll(fresh) : new Set<string>()), [g, fresh])
  const rows = flatten(g, (path, id) => (ql ? true : manual[path] ?? (freshAnc.has(id) || g.depth(id) < 1)), visible)

  useEffect(() => {
    if (!fresh) return
    const el = document.querySelector(`.v-tree [data-tree="${CSS.escape(fresh)}"]`)
    el?.scrollIntoView({ block: 'center' })
    const h = setTimeout(() => setState({ freshId: null }), 2500)
    return () => clearTimeout(h)
  }, [fresh])

  if (place) {
    return (
      <div className="view v-tree">
        <div className="wrap">
          <Placement g={g} rows={rows} name={place.name} origin={place.origin} />
        </div>
      </div>
    )
  }

  return (
    <div className="view v-tree">
      <div className="wrap">
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <input className="inp" type="search" value={q} placeholder={t('tree.filter')} aria-label={t('tree.filter')} onChange={(e) => setQ(e.target.value)} />
          {!narrow && (
            <button className="btn" onClick={() => newPageDialog('tree')}>
              {t('tree.new')}
            </button>
          )}
        </div>
        <div className="tree" role="tree" aria-label={t('tabs.tree')}>
          <div className="sz" aria-hidden="true" style={{ ['--d' as any]: 0 }} data-gp="" data-gb={rows[0]?.id ?? ''}>
            <button className="szb" tabIndex={-1} aria-label={t('pages.newHere')} onClick={() => newAt(null, rows[0]?.id ?? null)}>
              +
            </button>
          </div>
          {rows.map((r, i) => {
            const b = rows[i + 1]
            const level = b ? b.depth : 0
            const tg = gapTarget(g, rows, i, level)
            const lp = longPress((x, y) => setMenu({ x, y, id: r.id, parent: r.parent }))
            const n = r.kids
            const multi = g.parents(r.id).length > 1
            return (
              <div key={r.path} role="none">
                <div
                  className={'row' + (fresh === r.id ? ' fresh' : '')}
                  style={{ paddingLeft: 6 + r.depth * 22, ['--bc' as any]: g.color(r.id) }}
                  role="treeitem"
                  aria-level={r.depth + 1}
                  aria-expanded={n ? r.exp : undefined}
                  tabIndex={0}
                  data-tree={r.id}
                  onClick={() => !clickSuppressed() && openOnly(r.id)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setMenu({ x: e.clientX, y: e.clientY, id: r.id, parent: r.parent })
                  }}
                  {...lp}
                  onPointerDown={(e) => {
                    lp.onPointerDown(e)
                    startRowDrag(e, r.id, r.parent, g.title(r.id))
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') openOnly(r.id)
                    else if (e.key === 'ArrowRight' && n) setManual((m) => ({ ...m, [r.path]: true }))
                    else if (e.key === 'ArrowLeft') setManual((m) => ({ ...m, [r.path]: false }))
                    else if (e.key === 'Delete') deletePage(r.id, r.parent)
                    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      e.preventDefault()
                      const all = Array.from(document.querySelectorAll<HTMLElement>('.v-tree .row'))
                      const k = all.indexOf(e.currentTarget)
                      all[k + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
                    } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                      e.preventDefault()
                      const rc = e.currentTarget.getBoundingClientRect()
                      setMenu({ x: rc.left + 30, y: rc.bottom, id: r.id, parent: r.parent })
                    }
                  }}
                >
                  <button
                    className="tw"
                    tabIndex={-1}
                    aria-label={t('pages.toggle')}
                    style={{ visibility: n ? 'visible' : 'hidden' }}
                    onClick={(e) => {
                      e.stopPropagation()
                      setManual((m) => ({ ...m, [r.path]: !r.exp }))
                    }}
                  >
                    {r.exp ? '▾' : '▸'}
                  </button>
                  <span className="dot" style={{ background: g.color(r.id) }} />
                  <span style={{ fontWeight: matches.has(r.id) || r.depth === 0 ? 700 : 400 }}>
                    <Hl text={g.title(r.id)} q={matches.has(r.id) ? ql : ''} />
                  </span>
                  {multi && (
                    <span className="smp" title={t('pages.multi')}>
                      ⑂
                    </span>
                  )}
                  {n > 0 && <span className="cnt">{n === 1 ? t('pages.oneSubpage') : t('pages.nSubpages', { n })}</span>}
                </div>
                {!ql && (
                  <div className="sz" aria-hidden="true" style={{ ['--d' as any]: level * (22 / 14) }} data-gp={tg.parent ?? ''} data-gb={tg.before ?? ''}>
                    <button className="szb" tabIndex={-1} aria-label={t('pages.newHere')} onClick={() => newAt(tg.parent, tg.before)}>
                      +
                    </button>
                  </div>
                )}
              </div>
            )
          })}
          {!rows.length && <p className="note-s">{ql ? t('picker.noHits') : t('pages.noPages')}</p>}
        </div>
      </div>
      {menu && <RowMenu m={menu} onClose={() => setMenu(null)} />}
    </div>
  )
}

export { getState }
