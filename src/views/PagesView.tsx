import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react'
import { useStore, setState, getState, type Pane } from '../state/store'
import { G, PALETTE } from '../state/graph'
import { useT } from '../i18n'
import { openFrom, openOnly, openMain, closePane, openAllSubs, renamePage, newSubpage, newAt, reloadGraph, deletePage, t as tt, setView, movePage, dropTargetAt, updatePane } from '../state/actions'
import { setOutsideDrop, setIntoDrop } from '../editor/drag'
import { flatten, gapTarget, startRowDrag, clickSuppressed, longPress, RowMenu, type MenuState } from '../components/TreeKit'
import { open as openModal, anyOpen } from '../state/modals'
import { api, reveal, isTauri, type PageData } from '../api'
import { PageEditor } from '../editor/PageEditor'
import { SubRow } from '../editor/nodeviews'
import { Icon } from '../components/Icon'
import { Toolbar } from '../editor/Toolbar'
import { setDesk, reveal as showPane } from '../state/desk'
import { EdCtx, flushPage, getActive, useActive, type Entry } from '../editor/registry'

const PANE_MIN = 380
const GAP = 34

function useG() {
  const gv = useStore((s) => s.graph)
  const theme = useStore((s) => s.theme)
  return new G(gv, theme)
}

// ------------------------------------------------------------------ side tree

export function SideTree({ bare = false }: { bare?: boolean }) {
  const t = useT()
  const g = useG()
  const panes = useStore((s) => s.panes)
  const openIds = new Set(panes.map((p) => p.id))
  const [manual, setManual] = useState<Record<string, boolean>>({})
  const [menu, setMenu] = useState<MenuState | null>(null)
  const treeCmd = useStore((s) => s.treeCmd)
  /** every path with subpages, at `path` and below (all of them for '') */
  const branch = (path: string) => flatten(g, () => true).filter((r) => r.kids > 0 && (!path || r.path === path || r.path.startsWith(path + '/')))
  const setBranch = (path: string, open: boolean) =>
    setManual((m) => {
      const n = { ...m }
      for (const r of branch(path)) n[r.path] = open
      return n
    })
  useEffect(() => {
    if (treeCmd) setBranch('', treeCmd.open)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeCmd])
  // branches of open pages are expanded
  const auto = new Set<string>()
  for (const p of panes) {
    auto.add(p.id)
    for (const a of g.ancestorsAll(p.id)) auto.add(a)
  }
  const rows = flatten(g, (path, id) => manual[path] ?? auto.has(id))
  const out: React.ReactNode[] = []
  const gap = (i: number, key: string) => {
    // the + between rows: same level as the row below; after the last row of a branch, at the end of that branch
    const a = rows[i]
    const b = rows[i + 1]
    const level = b ? b.depth : 0
    const { parent, before } = gapTarget(g, rows, i, i < 0 ? 0 : level)
    return (
      <div className="sz" aria-hidden="true" style={{ ['--d' as any]: i < 0 ? 0 : level }} key={key} data-gp={parent ?? ''} data-gb={before ?? ''}>
        <button className="szb" tabIndex={-1} aria-label={t('pages.newHere')} title={t('pages.newHere')} onClick={() => newAt(parent, before)}>
          +
        </button>
      </div>
    )
    void a
  }
  out.push(gap(-1, 'g-top'))
  rows.forEach((r, i) => {
    const multi = g.parents(r.id).length > 1
    const lp = longPress((x, y) => setMenu({ x, y, id: r.id, parent: r.parent }))
    out.push(
      <div
        key={r.path}
        className={'sr' + (openIds.has(r.id) ? ' on' : '')}
        style={{ ['--d' as any]: r.depth, ['--bc' as any]: g.color(r.id) }}
        role="treeitem"
        aria-level={r.depth + 1}
        aria-expanded={r.kids ? r.exp : undefined}
        aria-selected={openIds.has(r.id)}
        tabIndex={0}
        data-tree={r.id}
        onClick={() => !clickSuppressed() && openMain(r.id)}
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
          if (e.key === 'Enter') openMain(r.id)
          else if (e.key === 'ArrowRight' && r.kids) setManual((m) => ({ ...m, [r.path]: true }))
          else if (e.key === 'ArrowLeft') setManual((m) => ({ ...m, [r.path]: false }))
          else if (e.key === 'Delete') deletePage(r.id, r.parent)
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const all = Array.from(document.querySelectorAll<HTMLElement>('.side .sr'))
            const k = all.indexOf(e.currentTarget)
            all[k + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
          } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
            e.preventDefault()
            const rc = e.currentTarget.getBoundingClientRect()
            setMenu({ x: rc.left + 20, y: rc.bottom, id: r.id, parent: r.parent })
          }
        }}
      >
        <button
          className="stw"
          tabIndex={-1}
          aria-label={t('pages.toggle')}
          style={{ visibility: r.kids ? 'visible' : 'hidden' }}
          title={t('pages.toggle') + ' · Shift: ' + t('pages.expandBranch').toLowerCase()}
          onClick={(e) => {
            e.stopPropagation()
            if (e.shiftKey || e.altKey) setBranch(r.path, !r.exp)
            else setManual((m) => ({ ...m, [r.path]: !r.exp }))
          }}
        >
          {r.exp ? '▾' : '▸'}
        </button>
        <span className="dot" style={{ background: g.color(r.id) }} />
        <span className="stt">{g.title(r.id)}</span>
        {multi && (
          <span className="smp" title={t('pages.multi')} aria-label={t('pages.multi')}>
            ⑂
          </span>
        )}
      </div>,
    )
    out.push(gap(i, 'g' + r.path))
  })
  return (
    <nav className={'side' + (bare ? ' bare' : '')} aria-label={t('pages.sideTree')}>
      {!bare && <div className="sh">{t('pages.sideTitle')}</div>}
      <div role="tree" aria-label={t('pages.sideTree')}>
        {out}
      </div>
      {menu && (
        <RowMenu
          m={menu}
          onClose={() => setMenu(null)}
          extra={(() => {
            const r = rows.find((x) => x.id === menu.id && x.parent === menu.parent)
            const scope = getState().narrow
              ? []
              : [
                  {
                    label: t('map.scopeHere'),
                    run: () => {
                      setDesk({ scope: menu.id })
                      showPane('map')
                    },
                  },
                ]
            if (!r || !r.kids) return scope
            return [
              { label: t('pages.expandBranch'), run: () => setBranch(r.path, true) },
              { label: t('pages.collapseBranch'), run: () => setBranch(r.path, false) },
              ...scope,
            ]
          })()}
        />
      )}
    </nav>
  )
}

// ------------------------------------------------------------------ connections sheet

function ConnSheet({ pane, k }: { pane: Pane; k: number }) {
  const t = useT()
  const g = useG()
  const theme = useStore((s) => s.theme)
  const id = pane.id
  const [data, setData] = useState<PageData | null>(null)
  useEffect(() => {
    api.page(id).then(setData).catch(() => setData(null))
  }, [id])
  const close = () => setState((s) => ({ panes: s.panes.map((p) => (p.key === pane.key ? { ...p, sheet: null } : p)) }))
  const list = (ids: string[]) =>
    ids.length ? (
      ids.map((x) => (
        <button key={x} className="lnk" onClick={() => openFrom(k, x, null)}>
          <span className="dot" style={{ background: g.color(x) }} />
          {g.title(x)}
        </button>
      ))
    ) : (
      <div className="note-s">{t('common.none')}</div>
    )
  const cur = g.p(id)?.color ?? null
  return (
    <aside className="sheet" aria-label={t('conn.title')}>
      <div className="mh">
        <h3 style={{ margin: 0 }}>{t('conn.title')}</h3>
        <button className="ib" aria-label={t('common.close')} onClick={close}>
          ×
        </button>
      </div>
      <h4>{t('conn.parents')}</h4>
      {g.parents(id).length ? list(g.parents(id)) : <div className="note-s">{t('pages.pathRoot')}</div>}
      <h4>{t('conn.linksOut')}</h4>
      {list(g.links(id))}
      <h4>{t('conn.backlinks')}</h4>
      {list(g.backlinks(id))}
      <h4>{t('conn.siblings')}</h4>
      {list(g.siblings(id).slice(0, 50))}
      <h4>{t('conn.color')}</h4>
      <div className="swatches">
        {PALETTE[theme].branch.map((c) => (
          <button
            key={c}
            className={cur === c ? 'on' : ''}
            style={{ background: c }}
            aria-label={c}
            onClick={async () => {
              await api.color(id, c)
              await reloadGraph()
            }}
          />
        ))}
        <button
          className={'btn ghost' + (cur ? '' : ' on')}
          style={{ width: 'auto', borderRadius: 999 }}
          onClick={async () => {
            await api.color(id, null)
            await reloadGraph()
          }}
        >
          {t('conn.resetColor')}
        </button>
      </div>
      <h4>{t('conn.file')}</h4>
      {data && <div className="path">{data.file}</div>}
      <div className="acts" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        <button
          className="btn ghost"
          onClick={async () => {
            if (!isTauri || !(await reveal(id))) {
              const { toast } = await import('../state/store')
              toast(t('conn.noFolderOpen'))
            }
          }}
        >
          {t('conn.openFolder')}
        </button>
        <button
          className="btn ghost"
          onClick={() => {
            setState({ mapSelect: id })
            setView('map')
          }}
        >
          {t('conn.showOnMap')}
        </button>
        <button className="btn ghost" onClick={() => openModal({ kind: 'history', id })}>
          {t('conn.history')}
        </button>
        <button
          className="btn danger"
          onClick={async () => {
            await flushPage(id)
            const pk = getState().panes.findIndex((p) => p.key === pane.key)
            const parentPane = pk > 0 ? getState().panes[pk - 1].id : null
            await deletePage(id, parentPane)
          }}
        >
          {t('conn.delete')}
        </button>
      </div>
    </aside>
  )
}

// ------------------------------------------------------------------ pane

function Title({ pane, entry }: { pane: Pane; entry: React.MutableRefObject<Entry | null> }) {
  const t = useT()
  const g = useG()
  const title = g.title(pane.id)
  const ref = useRef<HTMLSpanElement>(null)
  const begin = () => {
    const el = ref.current
    if (!el || el.isContentEditable) return
    el.contentEditable = 'true'
    el.focus()
    const r = document.createRange()
    r.selectNodeContents(el)
    getSelection()?.removeAllRanges()
    getSelection()?.addRange(r)
  }
  useEffect(() => {
    if (pane.focusTitle) {
      setTimeout(begin, 30)
      setState((s) => ({ panes: s.panes.map((p) => (p.key === pane.key ? { ...p, focusTitle: false } : p)) }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.focusTitle])
  return (
    <span
      ref={ref}
      className="et ct"
      title={t('pages.renameHint')}
      onDoubleClick={begin}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
          // Enter moves the cursor into the text
          setTimeout(() => {
            const ed = entry.current?.editor
            if (!ed) return
            const root = ed.view.dom.closest('.ed') as HTMLElement | null
            const r = ed.view.dom.getBoundingClientRect()
            root?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: r.left + 2, clientY: r.top + 4 }))
            ed.commands.focus('start')
          }, 50)
        } else if (e.key === 'Escape') {
          e.preventDefault()
          e.currentTarget.textContent = title
          e.currentTarget.blur()
        }
      }}
      onBlur={(e) => {
        const el = e.currentTarget
        if (!el.isContentEditable) return
        el.contentEditable = 'false'
        const v = el.textContent ?? ''
        el.textContent = title
        renamePage(pane.id, v)
      }}
      suppressContentEditableWarning
    >
      {title}
    </span>
  )
}

/** `desk`: desktop workspace – title row on top, `tools` (search, full screen, ×) at its end. */
export function PaneView({ pane, k, color, narrow, desk = false, tools }: { pane: Pane; k: number; color: string; narrow: boolean; desk?: boolean; tools?: React.ReactNode }) {
  const t = useT()
  const g = useG()
  const id = pane.id
  const entry = useRef<Entry | null>(null)
  const path = g.path(id)
  const inline = g.inlineKids(id)
  const n = useStore((s) => s.panes.length)
  const broken = useStore((s) => s.graph.pages[id]?.broken ?? false)
  const conn = g.links(id).length + g.backlinks(id).length + g.parents(id).length
  // the subpage being written in (cursor inside an embedded subpage of this page)
  const act = useActive(pane.key)
  // desktop search open in this title row: the row sticks to the top, the text stays where it is
  const searching = useStore((s) => desk && !!tools && s.desk.search)
  /** the pane's open path that ends at subpage `sid` (to keep it open after a change) */
  const subPath = (sid: string) => pane.open.find((x) => x.endsWith('/' + sid)) ?? null
  const subTarget = act && act.nested && act.id !== id && g.has(act.id) && !act.editor.isDestroyed && act.editor.isEditable ? act : null
  return (
    <section className="pane" style={{ ['--pc' as any]: color }} data-pane={k} aria-label={g.title(id)}>
      <EdCtx.Provider value={{ paneIndex: k, paneKey: pane.key, path: id, pageId: id }}>
        <div className="ps">
          {!desk && <Toolbar paneKey={pane.key} />}
          <div className={'phead' + (desk ? ' dphead' : '') + (searching ? ' searching' : '')}>
            <div className="crumb">
              {path.map((a, i) => (
                <span key={a} className={'cs-wrap' + (i === path.length - 1 ? ' lastc' : '')}>
                  <button className="cs" onClick={() => openOnly(a)}>
                    {g.title(a)}
                  </button>
                  <span className="sep"> › </span>
                </span>
              ))}
              {!narrow && <Title pane={pane} entry={entry} />}
            </div>
            <button
              className={'ib hide-phone' + (pane.sheet === 'conn' ? ' on' : '')}
              aria-expanded={pane.sheet === 'conn'}
              onClick={() => setState((s) => ({ panes: s.panes.map((p) => (p.key === pane.key ? { ...p, sheet: p.sheet ? null : 'conn' } : p)) }))}
            >
              {t('pages.connections')} {conn}
            </button>
            {desk && <span className="grow" />}
            {/* the first pane has these in the notes pane's own tools */}
            {desk && k > 0 && g.kids(id).length > 0 && (
              <>
                <button className="ib dt" title={t('pages.expandAll')} aria-label={t('pages.expandAll')} onClick={() => openAllSubs(pane.key, '', true)}>
                  <Icon n="expand" />
                </button>
                <button className="ib dt" title={t('pages.collapseAll')} aria-label={t('pages.collapseAll')} onClick={() => openAllSubs(pane.key, '', false)}>
                  <Icon n="collapse" />
                </button>
              </>
            )}
            {n > 1 && !(desk && k === 0) && (
              <button className="ib hide-phone" aria-label={t('pages.closePage')} title={t('pages.closePage')} onClick={() => closePane(k)}>
                ×
              </button>
            )}
            {tools}
          </div>
          {desk && <Toolbar paneKey={pane.key} />}
          <PageEditor key={id} id={id} onReady={(e) => (entry.current = e)} />
          {inline.length > 0 && (
            <div className="isubs">
              <div className="note-s">{t('pages.inlineSubs')}</div>
              {inline.map((c) => (
                <SubRow key={c} id={c} />
              ))}
            </div>
          )}
          {!broken && (
            <div className="acts" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
              <button
                className="btn ghost"
                onMouseDown={(e) => e.preventDefault()}
                onClick={async () => {
                  // while writing inside a subpage, the new subpage goes into that subpage (at the cursor)
                  if (subTarget) return subTarget.actions.subpage()
                  await flushPage(id)
                  newSubpage(k, id)
                }}
              >
                {subTarget ? t('pages.addSubTo', { name: g.title(subTarget.id) }) : t('pages.addSub')}
              </button>
              <button
                className="btn ghost"
                onMouseDown={(e) => e.preventDefault()}
                onClick={async () => {
                  // while writing inside a subpage, the page is added to that subpage
                  const host = subTarget ? subTarget.id : id
                  const path = subTarget ? subPath(subTarget.id) : null
                  const r = await openModal<{ id?: string } | null>({ kind: 'picker', mode: 'attach', host })
                  if (!r?.id) return
                  await flushPage(host)
                  try {
                    await api.attach(host, r.id)
                    if (path) updatePane(pane.key, (p) => ({ open: [...new Set([...p.open, path])] }))
                    await reloadGraph()
                  } catch (e: any) {
                    const { toast } = await import('../state/store')
                    toast(tt('common.error', { msg: String(e?.message ?? e) }))
                  }
                }}
              >
                {subTarget ? t('pages.attachTo', { name: g.title(subTarget.id) }) : t('pages.attachExisting')}
              </button>
            </div>
          )}
        </div>
        {pane.sheet === 'conn' && <ConnSheet pane={pane} k={k} />}
      </EdCtx.Provider>
    </section>
  )
}

// ------------------------------------------------------------------ connectors

/** Curves from the clicked element to the top corner of the page it opened. */
function Connectors({ host, panes }: { host: React.RefObject<HTMLDivElement | null>; panes: Pane[] }) {
  const [paths, setPaths] = useState<{ d: string; c: string; dash: boolean }[]>([])
  const theme = useStore((s) => s.theme)
  const update = useCallback(() => {
    const el = host.current
    if (!el) return
    const hr = el.getBoundingClientRect()
    const out: { d: string; c: string; dash: boolean }[] = []
    const paneEls = Array.from(el.querySelectorAll<HTMLElement>(':scope > .pane'))
    el.querySelectorAll('.act').forEach((x) => x.classList.remove('act'))
    for (let i = 1; i < paneEls.length; i++) {
      const prev = paneEls[i - 1]
      const cur = paneEls[i]
      const pk = Number(cur.dataset.pane)
      const pane = panes[pk]
      if (!pane || !pane.from || Number(prev.dataset.pane) !== pk - 1) continue
      const color = getComputedStyle(cur).getPropertyValue('--pc').trim()
      const scroller = prev.querySelector<HTMLElement>('.ps')
      const cands = Array.from(prev.querySelectorAll<HTMLElement>(`[data-nav="${CSS.escape(pane.id)}"]`))
      if (!cands.length || !scroller) continue
      const sr = scroller.getBoundingClientRect()
      const target = cands.find((c) => {
        const r = c.getBoundingClientRect()
        return r.bottom > sr.top && r.top < sr.bottom
      }) ?? cands[0]
      const head = target.classList.contains('sub') ? (target.querySelector<HTMLElement>('.subh') ?? target) : target
      head.classList.add('act')
      head.style.setProperty('--ac', color)
      const r = head.getBoundingClientRect()
      let y = r.top + r.height / 2
      let dash = false
      if (y < sr.top) (y = sr.top + 4), (dash = true)
      if (y > sr.bottom) (y = sr.bottom - 4), (dash = true)
      const x1 = Math.min(r.right, sr.right) - hr.left
      const y1 = y - hr.top
      const cr = cur.getBoundingClientRect()
      const x2 = cr.left - hr.left
      const y2 = cr.top - hr.top + 14
      const mx = (x1 + x2) / 2
      out.push({ d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, c: color, dash })
    }
    setPaths((old) => (JSON.stringify(old) === JSON.stringify(out) ? old : out))
  }, [host, panes])
  useLayoutEffect(() => {
    let raf = 0
    const sched = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(update)
    }
    sched()
    const el = host.current
    el?.addEventListener('scroll', sched, true)
    addEventListener('resize', sched)
    const mo = new MutationObserver(sched)
    if (el) mo.observe(el, { childList: true, subtree: true })
    const iv = setInterval(sched, 1000)
    return () => {
      cancelAnimationFrame(raf)
      el?.removeEventListener('scroll', sched, true)
      removeEventListener('resize', sched)
      mo.disconnect()
      clearInterval(iv)
    }
  }, [update, host, theme])
  return (
    <svg className="conn-svg" aria-hidden="true">
      {paths.map((p, i) => (
        <path
          key={i}
          d={p.d}
          fill="none"
          stroke={p.c}
          strokeWidth={theme === 'dark' ? 2 : 2.5}
          strokeDasharray={p.dash ? '6 5' : undefined}
          style={theme === 'dark' ? { filter: `drop-shadow(0 0 4px ${p.c})` } : undefined}
        />
      ))}
    </svg>
  )
}

// ------------------------------------------------------------------ find on page

function FindBar({ onClose }: { onClose: () => void }) {
  const t = useT()
  const [q, setQ] = useState('')
  const [miss, setMiss] = useState(false)
  const find = (back = false) => {
    if (!q) return
    const ok = (window as any).find?.(q, false, back, true, false, false, false)
    setMiss(!ok)
  }
  return (
    <div className="findbar" role="search">
      <input
        className="inp"
        autoFocus
        value={q}
        aria-label={t('pages.find')}
        placeholder={t('pages.find')}
        onChange={(e) => {
          setQ(e.target.value)
          setMiss(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            find(e.shiftKey)
            ;(e.target as HTMLInputElement).focus()
          } else if (e.key === 'Escape') onClose()
        }}
        style={miss ? { outline: '2px solid #d33' } : undefined}
      />
      <button className="ib" aria-label={t('pages.findPrev')} onClick={() => find(true)}>
        ↑
      </button>
      <button className="ib" aria-label={t('pages.findNext')} onClick={() => find(false)}>
        ↓
      </button>
      <button className="ib" aria-label={t('common.close')} onClick={onClose}>
        ×
      </button>
    </div>
  )
}

// ------------------------------------------------------------------ view

/** `only`: desktop with the map beside – just the first page here; the others open over the map. */
export function PagesView({ desk = false, only = false, tools }: { desk?: boolean; only?: boolean; tools?: React.ReactNode } = {}) {
  const t = useT()
  const panes = useStore((s) => s.panes)
  const narrow = useStore((s) => s.narrow)
  const theme = useStore((s) => s.theme)
  const hasPages = useStore((s) => s.graph.top.length > 0)
  const host = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(3)
  const [find, setFind] = useState(false)

  useLayoutEffect(() => {
    const el = host.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth - 20
      let f = Math.max(1, Math.min(3, Math.floor((w + GAP) / (PANE_MIN + GAP))))
      // collapsed pages take a 44 px spine each
      if (getState().panes.length > f && f > 1 && (w - 44 - GAP - (f - 1) * GAP) / f < PANE_MIN) f--
      setFit(f)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [narrow, panes.length])

  useEffect(() => {
    if (!panes.length) {
      const g = new G(getState().graph, getState().theme)
      const first = getState().settings?.recent.find((r) => g.has(r)) ?? g.top()[0]
      if (first) openOnly(first)
    }
  }, [panes.length, hasPages])

  // a subpage dragged out of its page: drop onto another page, subpage row or tree row
  useEffect(() => {
    setOutsideDrop(async (ev, id, from) => {
      const tg = dropTargetAt(ev.clientX, ev.clientY)
      if (!tg || tg.to === id || (tg.to === from && !tg.before)) return false
      await movePage(id, from, tg.to, tg.before)
      return true
    })
    setIntoDrop((id, from, to) => movePage(id, from, to, null))
    return () => {
      setOutsideDrop(null)
      setIntoDrop(null)
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !anyOpen()) {
        e.preventDefault()
        setFind(true)
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const pal = PALETTE[theme].pane
  const visible = narrow || only ? 1 : fit
  const firstShown = only ? 0 : Math.max(0, panes.length - visible)
  const shownPanes = only ? panes.slice(0, 1) : panes.slice(firstShown)
  const g = new G(getState().graph, theme)

  return (
    <div className={'view v-pages' + (desk ? ' desk' : '')}>
      {!narrow && !desk && <SideTree />}
      <div className="panes" ref={host}>
        {!panes.length && (
          <div className="welcome">
            <p>{t('pages.noPages')}</p>
            <button className="btn" onClick={() => newAt(null, null)}>
              {t('pages.firstPage')}
            </button>
          </div>
        )}
        {!narrow &&
          panes.slice(0, firstShown).map((p, k) => (
            <button
              key={p.key}
              className="spine"
              style={{ ['--pc' as any]: pal[k % pal.length] }}
              title={t('pages.showSpine', { title: g.title(p.id) })}
              aria-label={t('pages.showSpine', { title: g.title(p.id) })}
              onClick={() => setState((s) => ({ panes: s.panes.slice(0, k + 1) }))}
            >
              {g.title(p.id)}
            </button>
          ))}
        {shownPanes.map((p, i) => {
          const k = firstShown + i
          return <PaneView key={p.key} pane={p} k={k} color={pal[k % pal.length]} narrow={narrow} desk={desk} tools={desk && i === 0 ? tools : undefined} />
        })}
        {!narrow && !only && <Connectors host={host} panes={panes} />}
        {find && <FindBar onClose={() => setFind(false)} />}
      </div>
    </div>
  )
}

export { getActive }
