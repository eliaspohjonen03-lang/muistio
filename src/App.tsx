import { useEffect, useRef, lazy, Suspense } from 'react'
import { useStore, setState, getState, type View } from './state/store'
import { useT } from './i18n'
import { setView, back, newPageDialog, closePane, renamePage, updatePane } from './state/actions'
import { Modals } from './components/Modals'
import { Toasts } from './components/Toasts'
import { Welcome } from './views/Welcome'
import { PagesView } from './views/PagesView'
import { TreeView } from './views/TreeView'
import { SearchView } from './views/SearchView'
import { SettingsView } from './views/SettingsView'
import { open as openModal, anyOpen } from './state/modals'
import { install } from './state/updates'
import { G } from './state/graph'
import { isTauri } from './api'
import { DeskSide, DeskWork, deskFollow } from './views/Desk'
import { Tour } from './tour/Tour'
import { setDesk, reveal } from './state/desk'

const MapView = lazy(() => import('./views/MapView'))

const TABS: { v: View; k: string }[] = [
  { v: 'pages', k: 'tabs.pages' },
  { v: 'map', k: 'tabs.map' },
  { v: 'tree', k: 'tabs.tree' },
  { v: 'search', k: 'tabs.search' },
  { v: 'settings', k: 'tabs.settings' },
]

function PhoneTitle() {
  const t = useT()
  const panes = useStore((s) => s.panes)
  const gv = useStore((s) => s.graph)
  const theme = useStore((s) => s.theme)
  const top = panes[panes.length - 1]
  const g = new G(gv, theme)
  const ref = useRef<HTMLHeadingElement>(null)
  const title = top ? g.title(top.id) : ''
  const conn = top ? g.links(top.id).length + g.backlinks(top.id).length + g.parents(top.id).length : 0
  return (
    <>
      <button className="hb hback" aria-label={t('common.back')} onClick={back} style={{ visibility: panes.length > 1 ? 'visible' : 'hidden' }}>
        ‹
      </button>
      <h1
        ref={ref}
        title={t('pages.renameHint')}
        onDoubleClick={(e) => {
          const el = e.currentTarget
          if (!top || el.isContentEditable) return
          el.contentEditable = 'true'
          el.focus()
          const r = document.createRange()
          r.selectNodeContents(el)
          getSelection()?.removeAllRanges()
          getSelection()?.addRange(r)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') {
            e.preventDefault()
            if (e.key === 'Escape') e.currentTarget.textContent = title
            e.currentTarget.blur()
          }
        }}
        onBlur={(e) => {
          const el = e.currentTarget
          if (!el.isContentEditable) return
          el.contentEditable = 'false'
          if (top) renamePage(top.id, el.textContent ?? '')
        }}
        suppressContentEditableWarning
      >
        {title}
      </h1>
      {top && (
        <button className={'hb hconn' + (top.sheet ? ' on' : '')} onClick={() => updatePane(top.key, (p) => ({ sheet: p.sheet ? null : 'conn' }))}>
          {t('pages.connections')} {conn}
        </button>
      )}
    </>
  )
}

export function App() {
  const t = useT()
  const ready = useStore((s) => s.ready)
  const vault = useStore((s) => s.vault)
  const view = useStore((s) => s.view)
  const narrow = useStore((s) => s.narrow)
  const editing = useStore((s) => s.editing)
  const appRef = useRef<HTMLDivElement>(null)
  const firstKey = useStore((s) => s.panes[0]?.key ?? 0)
  const seenKey = useRef<number | null>(null)

  // Desktop has no tabs: views other than settings show up as panes.
  useEffect(() => {
    if (narrow || view === 'settings' || view === 'pages') return
    deskFollow(view)
    setState({ view: 'pages' })
  }, [view, narrow])
  // a page opened from the map (full screen) brings the notes back
  useEffect(() => {
    // not while starting: the first page opening then must not undo a closed notes pane
    if (seenKey.current !== null && firstKey !== seenKey.current && !narrow && getState().ready) reveal('notes')
    seenKey.current = firstKey
  }, [firstKey, narrow])

  // Touchpad pinch is switched on for the window so the map gets it (as a
  // ctrl+wheel event); everywhere else pinch and the zoom keys do nothing,
  // so the app itself never zooms.
  useEffect(() => {
    if (!isTauri) return
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey && !(e.target as HTMLElement).closest?.('canvas')) e.preventDefault()
    }
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', '0'].includes(e.key)) e.preventDefault()
    }
    addEventListener('wheel', wheel, { passive: false })
    addEventListener('keydown', key, true)
    return () => {
      removeEventListener('wheel', wheel)
      removeEventListener('keydown', key, true)
    }
  }, [])

  // Pending edits are saved before the window closes or goes to the background.
  useEffect(() => {
    const save = () => import('./editor/registry').then((m) => m.flushAll()).catch(() => {})
    const vis = () => document.visibilityState === 'hidden' && save()
    addEventListener('beforeunload', save)
    document.addEventListener('visibilitychange', vis)
    let un: (() => void) | null = null
    let gone = false
    if (isTauri)
      import('@tauri-apps/api/window').then(({ getCurrentWindow }) =>
        getCurrentWindow()
          .onCloseRequested(() => Promise.race([save(), new Promise((r) => setTimeout(r, 3000))]).then(() => {}))
          .then((f) => (gone ? f() : (un = f))),
      )
    return () => {
      gone = true
      un?.()
      removeEventListener('beforeunload', save)
      document.removeEventListener('visibilitychange', vis)
    }
  }, [])

  useEffect(() => {
    const el = appRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      const n = el.clientWidth < 700
      if (n !== getState().narrow) setState({ narrow: n })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ready, narrow, vault])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey
      if (!mod || anyOpen()) return
      const k = e.key.toLowerCase()
      if (k === 'k' && !getState().narrow) {
        e.preventDefault()
        setState({ view: 'pages' })
        reveal('notes')
        setDesk({ search: true })
      } else if (k === 'p') {
        e.preventDefault()
        openModal({ kind: 'picker', mode: 'quick' })
      } else if (k === 'n' && !e.shiftKey) {
        e.preventDefault()
        newPageDialog(getState().view)
      } else if (k === 'w') {
        const p = getState().panes
        if (getState().view === 'pages' && p.length > 1) {
          e.preventDefault()
          closePane(p.length - 1)
        }
      }
    }
    addEventListener('keydown', onKey)
    // track editing state for the floating + button
    const onFocus = () => {
      const a = document.activeElement as HTMLElement | null
      const ed = !!(a && (a.isContentEditable || a.closest?.('.ProseMirror')))
      if (ed !== getState().editing) setState({ editing: ed })
    }
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', () => setTimeout(onFocus, 0))
    return () => {
      removeEventListener('keydown', onKey)
      document.removeEventListener('focusin', onFocus)
    }
  }, [])

  if (!ready) return <div className="welcome note-s">{t('common.loading')}</div>
  if (!vault)
    return (
      <>
        <Welcome />
        <UpdateBanner />
        <Modals />
        <Toasts />
        <Tour />
      </>
    )

  const extras = (
    <>
      <UpdateBanner />
      <Modals />
      <Toasts />
      <Tour />
    </>
  )

  if (!narrow)
    return (
      <div className={'app desk' + (editing ? ' editing' : '')} data-view={view} ref={appRef}>
        <DeskSide />
        <main className="main">
          <DeskWork />
        </main>
        {extras}
      </div>
    )

  return (
    <div className={'app' + (editing ? ' editing' : '') + (narrow ? ' narrow' : '')} data-view={view} ref={appRef}>
      <header className="top">
        {view === 'pages' && <PhoneTitle />}
        <nav className="tabs" role="tablist" aria-label={t('app.name')}>
          {TABS.map((tb) => (
            <button key={tb.v} role="tab" aria-selected={view === tb.v} onClick={() => setView(tb.v)} data-tab={tb.v}>
              {tb.v === 'settings' ? '⚙ ' : ''}
              {t(tb.k)}
            </button>
          ))}
        </nav>
        <span className="grow" />
      </header>
      <main className="main">
        {view === 'pages' && <PagesView />}
        {view === 'map' && (
          <Suspense fallback={<div className="note-s" style={{ padding: 20 }}>{t('common.loading')}</div>}>
            <MapView />
          </Suspense>
        )}
        {view === 'tree' && <TreeView />}
        {view === 'search' && <SearchView />}
        {view === 'settings' && <SettingsView />}
      </main>
      <button className="fab" aria-label={t('fab.new')} onClick={() => newPageDialog(getState().view)}>
        +
      </button>
      {extras}
    </div>
  )
}

/** "A new version is available" with install and later; also on the welcome page. */
function UpdateBanner() {
  const t = useT()
  const update = useStore((s) => s.update)
  const installing = useStore((s) => s.installing)
  return (
    <>
      {update && (
        <div className="upd" role="status">
          <b>{t('update.available', { v: update.version })}</b>
          {update.notes && (
            <details>
              <summary>{t('settings.whatsNew')}</summary>
              <div className="note-s" style={{ whiteSpace: 'pre-wrap', maxWidth: 360 }}>
                {update.notes}
              </div>
            </details>
          )}
          <button className="btn" disabled={installing} onClick={install}>
            {installing ? t('settings.installing') : t('update.install')}
          </button>
          <button className="btn ghost" onClick={() => setState({ update: null })}>
            {t('update.later')}
          </button>
        </div>
      )}
    </>
  )
}
