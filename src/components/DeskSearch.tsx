// Desktop search: a field in the page's title row with suggestions below it,
// like a browser's search box. Same search language and results as the
// search view; the operator being typed is explained above the hits.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, type Hit } from '../api'
import { useStore, setState } from '../state/store'
import { G } from '../state/graph'
import { useT } from '../i18n'
import { openOnly, openFrom } from '../state/actions'
import { setDesk } from '../state/desk'
import { HELP, Snip, reasonText } from '../views/SearchView'

/** What clicking a line of the help inserts. */
const INSERT = ['', '""', '#', 'under:', 'link:', 'near:""~2', 'has:', 'modified:', '-']

/** Index into HELP for the word being typed, or null for a plain word. */
function opOf(q: string): number | null {
  const w = (q.match(/\S+$/)?.[0] ?? '').replace(/^-(?=\w+:)/, '')
  if (!w) return null
  if (/^(under|in):/.test(w)) return 3
  if (/^link:/.test(w)) return 4
  if (/^near:/.test(w)) return 5
  if (/^has:/.test(w)) return 6
  if (/^(modified|created):/.test(w)) return 7
  if (w.startsWith('#') || /^tag:/.test(w)) return 2
  if (w.startsWith('"')) return 1
  if (w.startsWith('-')) return 8
  return null
}

export function DeskSearch() {
  const t = useT()
  const query = useStore((s) => s.query)
  const gv = useStore((s) => s.graph)
  const theme = useStore((s) => s.theme)
  const recent = useStore((s) => s.settings?.recent ?? [])
  const g = new G(gv, theme)
  const [res, setRes] = useState<{ total: number; hits: Hit[]; ms: number } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [sel, setSel] = useState(0)
  const [help, setHelp] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const inp = useRef<HTMLInputElement>(null)
  const caret = useRef<number | null>(null)

  useEffect(() => {
    // no scrolling to the field: the title row sticks to the top of the page instead
    inp.current?.focus({ preventScroll: true })
    inp.current?.select()
    const away = (e: PointerEvent) => {
      const el = e.target as HTMLElement
      if (box.current?.contains(el) || el.closest?.('[data-desk-search]')) return
      setDesk({ search: false })
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [])

  useEffect(() => {
    const q = query.trim()
    setSel(0)
    if (!q) {
      setRes(null)
      return
    }
    let live = true
    const h = setTimeout(() => {
      api
        .search(q, 30)
        .then((r) => {
          if (!live) return
          setRes(r)
          setErr(null)
        })
        .catch((e) => live && setErr(String(e?.message ?? e)))
    }, 120)
    return () => {
      live = false
      clearTimeout(h)
    }
  }, [query, gv])

  useLayoutEffect(() => {
    const el = inp.current
    if (caret.current === null || !el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(caret.current, caret.current)
    caret.current = null
  }, [query])

  const insert = (ex: string) => {
    const q = (query.trim() ? query.trim() + ' ' : '') + ex
    caret.current = ex.includes('""') ? q.length - ex.length + ex.indexOf('""') + 1 : q.length
    setHelp(false)
    setState({ query: q })
  }
  const open = (id: string, beside = false) => {
    if (beside) openFrom(0, id, null)
    else openOnly(id)
    setState({ query: '' })
    setDesk({ search: false })
  }

  const recentIds = recent.filter((r) => g.has(r) && r !== '').slice(0, 8)
  const ids = res ? res.hits.map((h) => h.id) : query.trim() ? [] : recentIds
  const op = opOf(query)
  const pathOf = (id: string) =>
    g
      .path(id)
      .map((a) => g.title(a))
      .join(' › ')

  return (
    <div className="dsearch" ref={box} role="search">
      <input
        ref={inp}
        className="inp"
        type="search"
        value={query}
        placeholder={t('search.placeholder')}
        aria-label={t('search.placeholder')}
        aria-controls="dsearch-list"
        onChange={(e) => {
          setHelp(false)
          setState({ query: e.target.value })
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setDesk({ search: false })
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setSel((i) => Math.max(0, Math.min(ids.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))))
          } else if (e.key === 'Enter' && ids[sel]) open(ids[sel], e.shiftKey || e.ctrlKey || e.metaKey)
        }}
      />
      <button className={'ib dshelp' + (help ? ' on' : '')} title={t('desk.searchHelp')} aria-label={t('desk.searchHelp')} aria-pressed={help} onClick={() => setHelp((v) => !v)}>
        ?
      </button>
      <div className="ddrop" id="dsearch-list" role="listbox" aria-label={t('desk.search')}>
        {help ? (
          <div className="dhelp">
            <div className="lbl">{t('search.help')}</div>
            {HELP.map((k, i) => (
              <button key={k} title={t('search.' + k)} onClick={() => insert(INSERT[i])}>
                <code>{t(`search.ex.${i}`)}</code>
                <span>{t('search.' + k)}</span>
              </button>
            ))}
          </div>
        ) : (
          <>
            {op !== null && (
              <div className="dhint">
                <code>{t(`search.ex.${op}`)}</code> – {t('search.' + HELP[op])}
              </div>
            )}
            {err && <div className="warn">{t('common.error', { msg: err })}</div>}
            {res ? (
              <div className="note-s dstat" role="status">
                {t('search.hits', { n: res.total })} · {t('search.ms', { ms: res.ms })}
              </div>
            ) : (
              !query.trim() && <div className="note-s dstat">{t('search.recent')}</div>
            )}
            {ids.map((id, i) => {
              const h = res?.hits[i]
              return (
                <div key={id} role="none" className={'drow' + (i === sel ? ' sel' : '')} onMouseMove={() => setSel(i)}>
                <button role="option" aria-selected={i === sel} className="dhit" onClick={(e) => open(id, e.shiftKey || e.ctrlKey || e.metaKey)}>
                  {(h ? h.path.length > 0 : g.path(id).length > 0) && <div className="note-s">{h ? h.path.join(' › ') : pathOf(id)}</div>}
                  <b>
                    <span className="dot" style={{ background: g.has(id) ? g.color(id) : 'var(--mut)', marginRight: 8 }} />
                    {h ? h.title : g.title(id)}
                  </b>
                  {h && h.reasons.length > 0 && (
                    <span className="why">
                      {h.reasons.slice(0, 4).map((r, j) => (
                        <span key={j}>{reasonText(t, r)}</span>
                      ))}
                    </span>
                  )}
                  {!h && <span className="why"><span>{t('search.r_recent')}</span></span>}
                  {h?.snippet && (
                    <div className="snip">
                      <Snip s={h.snippet} />
                    </div>
                  )}
                </button>
                {/* for the mouse; on the keyboard Shift+Enter does the same */}
                <button className="dbeside" tabIndex={-1} aria-hidden="true" title={t('pages.openBeside') + ' (Shift+Enter)'} onClick={() => open(id, true)}>
                  {t('pages.openBeside')}
                </button>
                </div>
              )
            })}
            {res && !res.hits.length && <div className="note-s dstat">{t('picker.noHits')}</div>}
          </>
        )}
      </div>
    </div>
  )
}
