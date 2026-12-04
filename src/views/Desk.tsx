// Desktop layout: a sidebar (Koti, Kartta, Muistiinpanot, Haku, the tree,
// Asetukset) and a workspace with the notes and the map side by side.
import { lazy, Suspense, useRef, useState } from 'react'
import { useStore, getState, setState } from '../state/store'
import { PALETTE } from '../state/graph'
import { useT } from '../i18n'
import { setView, openAllSubs } from '../state/actions'
import { setDesk, shown, home, togglePane, fullPane, closeDeskPane, reveal, mapFlags, setMapFlag, type DPane } from '../state/desk'
import { Icon } from '../components/Icon'
import { Crash } from '../components/Crash'
import { DeskSearch } from '../components/DeskSearch'
import { PagesView, PaneView, SideTree } from './PagesView'
import { SettingsView } from './SettingsView'

const MapView = lazy(() => import('./MapView'))

function MapChecks() {
  const t = useT()
  const desk = useStore((s) => s.desk)
  const settings = useStore((s) => s.settings)
  const f = mapFlags(desk, settings)
  return (
    <div className="dchk" role="group" aria-label={t('desk.layers')}>
      {(['hier', 'net', 'own'] as const).map((k) => (
        <label key={k}>
          <input type="checkbox" checked={f[k]} onChange={(e) => setMapFlag(k, e.target.checked)} />
          {t('desk.' + k)}
        </label>
      ))}
    </div>
  )
}

/** "Hierarkia + Verkko" etc. under the Kartta row while the checkboxes are folded. */
function MapSummary({ onOpen }: { onOpen: () => void }) {
  const t = useT()
  const desk = useStore((s) => s.desk)
  const settings = useStore((s) => s.settings)
  const f = mapFlags(desk, settings)
  const parts = [f.hier && t('desk.hier'), f.net && t('desk.net')].filter(Boolean) as string[]
  if (!parts.length) parts.push(t('desk.noLines'))
  if (f.own) parts.push(t('desk.own'))
  return (
    <button className="dsum" title={t('desk.layers')} onClick={onOpen}>
      {parts.join(' + ')}
    </button>
  )
}

export function DeskSide() {
  const t = useT()
  const desk = useStore((s) => s.desk)
  const view = useStore((s) => s.view)
  const [pop, setPop] = useState(false)
  // map checkboxes: folded each time the app starts
  const [opts, setOpts] = useState(false)
  const rail = desk.treeHidden || desk.full === 'map'
  const inWork = view !== 'settings'
  const homeOn = inWork && !desk.full && desk.notes && desk.map
  const item = (p: DPane, icon: string, name: string, extra?: React.ReactNode) => {
    const on = inWork && shown(desk, p)
    return (
      <div className="dni">
        <button
          className={'dnb' + (on ? ' pon' : '')}
          aria-pressed={on}
          title={t('desk.toggle', { name })}
          onClick={() => {
            if (!inWork) {
              setView('pages')
              reveal(p)
            } else togglePane(p)
          }}
        >
          <Icon n={icon} />
          <span className="dl">{name}</span>
          <span className={'dsw' + (on ? ' y' : '')} aria-hidden="true" />
        </button>
        {extra}
        <button
          className={'dib' + (desk.full === p && inWork ? ' on' : '')}
          title={desk.full === p ? t('desk.unfull') : t('desk.full', { name })}
          aria-label={desk.full === p ? t('desk.unfull') : t('desk.full', { name })}
          onClick={() => {
            setView('pages')
            fullPane(p)
          }}
        >
          <Icon n={desk.full === p ? 'unfull' : 'full'} />
        </button>
      </div>
    )
  }
  return (
    <aside className={'dside' + (rail ? ' rail' : '')}>
      <nav className="dnav" aria-label={t('app.name')}>
        <button
          className={'dnb' + (homeOn ? ' on' : '')}
          title={t('desk.homeHint')}
          onClick={() => {
            setView('pages')
            home()
          }}
        >
          <Icon n="home" />
          <span className="dl">{t('desk.home')}</span>
        </button>
        {item(
          'map',
          'map',
          t('desk.map'),
          !rail && (
            <button className="dib dexp" aria-expanded={opts} title={t('desk.layers')} aria-label={t('desk.layers')} onClick={() => setOpts((v) => !v)}>
              <Icon n={opts ? 'down' : 'right'} />
            </button>
          ),
        )}
        {!rail && (opts ? <MapChecks /> : <MapSummary onOpen={() => setOpts(true)} />)}
        {rail && (
          <button className={'dnb' + (pop ? ' on' : '')} title={t('desk.layers')} aria-label={t('desk.layers')} aria-expanded={pop} onClick={() => setPop((v) => !v)}>
            <Icon n="layers" />
          </button>
        )}
        {rail && pop && (
          <div className="dpop">
            <MapChecks />
          </div>
        )}
        {item('notes', 'notes', t('desk.notes'), !rail && <span className="dexp" aria-hidden="true" />)}
        <button
          className={'dnb' + (desk.search && inWork ? ' on' : '')}
          data-desk-search=""
          title={t('desk.search') + ' (Ctrl+K)'}
          onClick={() => {
            setView('pages')
            if (!desk.search) reveal('notes')
            setDesk({ search: !desk.search })
          }}
        >
          <Icon n="search" />
          <span className="dl">{t('desk.search')}</span>
        </button>
      </nav>
      <div className="dsep" />
      <div className="dth">
        <span className="dl">{t('pages.sideTitle')}</span>
        {!rail && (
          <span className="dthb">
            <button className="dib" title={t('pages.expandAll')} aria-label={t('pages.expandAll')} onClick={() => setState((s) => ({ treeCmd: { seq: (s.treeCmd?.seq ?? 0) + 1, open: true } }))}>
              <Icon n="expand" />
            </button>
            <button className="dib" title={t('pages.collapseAll')} aria-label={t('pages.collapseAll')} onClick={() => setState((s) => ({ treeCmd: { seq: (s.treeCmd?.seq ?? 0) + 1, open: false } }))}>
              <Icon n="collapse" />
            </button>
          </span>
        )}
        <button
          className="dib"
          disabled={desk.full === 'map'}
          title={rail ? t('desk.showTree') : t('desk.hideTree')}
          aria-label={rail ? t('desk.showTree') : t('desk.hideTree')}
          onClick={() => setDesk({ treeHidden: !desk.treeHidden })}
        >
          <Icon n={rail ? 'right' : 'left'} />
        </button>
      </div>
      <div className="dtree" aria-hidden={rail}>
        {!rail && (
          <Crash>
            <SideTree bare />
          </Crash>
        )}
      </div>
      <div className="dfoot">
        <button className={'dnb' + (view === 'settings' ? ' on' : '')} title={t('desk.settings')} onClick={() => setView(view === 'settings' ? 'pages' : 'settings')}>
          <Icon n="gear" />
          <span className="dl">{t('desk.settings')}</span>
        </button>
      </div>
    </aside>
  )
}

function NotesTools() {
  const t = useT()
  const desk = useStore((s) => s.desk)
  const name = t('desk.notes')
  const first = useStore((s) => s.panes[0]?.key ?? null)
  return (
    <span className="dtw">
      {desk.search && <DeskSearch />}
      {first !== null && !desk.search && (
        <>
          <button className="ib dt" title={t('pages.expandAll')} aria-label={t('pages.expandAll')} onClick={() => openAllSubs(first, '', true)}>
            <Icon n="expand" />
          </button>
          <button className="ib dt" title={t('pages.collapseAll')} aria-label={t('pages.collapseAll')} onClick={() => openAllSubs(first, '', false)}>
            <Icon n="collapse" />
          </button>
        </>
      )}
      <button className="ib dt" title={desk.full === 'notes' ? t('desk.unfull') : t('desk.full', { name })} aria-label={desk.full === 'notes' ? t('desk.unfull') : t('desk.full', { name })} onClick={() => fullPane('notes')}>
        <Icon n={desk.full === 'notes' ? 'unfull' : 'full'} />
      </button>
      <button className="ib dt" title={t('desk.close', { name })} aria-label={t('desk.close', { name })} onClick={() => closeDeskPane('notes')}>
        <Icon n="x" />
      </button>
    </span>
  )
}

export function DeskWork() {
  const t = useT()
  const desk = useStore((s) => s.desk)
  const view = useStore((s) => s.view)
  const panes = useStore((s) => s.panes)
  const theme = useStore((s) => s.theme)
  const ws = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState(false)

  if (view === 'settings')
    return (
      <div className="dws">
        <div className="dpane dset">
          <SettingsView />
        </div>
      </div>
    )

  const sn = shown(desk, 'notes')
  const sm = shown(desk, 'map')
  const both = sn && sm
  const last = panes.length - 1
  const pal = PALETTE[theme].pane

  const onSplit = (e: React.PointerEvent) => {
    const el = e.currentTarget as HTMLElement
    const r = ws.current!.getBoundingClientRect()
    el.setPointerCapture(e.pointerId)
    setDrag(true)
    const move = (ev: PointerEvent) => {
      const v = Math.min(0.8, Math.max(0.2, (ev.clientX - r.left) / r.width))
      setDesk({ split: Math.round(v * 1000) / 1000 })
    }
    const up = () => {
      setDrag(false)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
  }

  return (
    <div className={'dws' + (drag ? ' dragging' : '')} ref={ws}>
      {sn && (
        <div className="dpane dnotes" style={{ flex: both ? `${desk.split} 1 0` : '1 1 0' }}>
          <Crash>
            <PagesView desk only={sm} tools={<NotesTools />} />
          </Crash>
        </div>
      )}
      {both && <div className="dsplit" role="separator" aria-orientation="vertical" aria-label={t('desk.split')} title={t('desk.split')} onPointerDown={onSplit} />}
      {sm && (
        <div className="dpane dmap" style={{ flex: both ? `${1 - desk.split} 1 0` : '1 1 0' }}>
          <Suspense fallback={<div className="note-s" style={{ padding: 20 }}>{t('common.loading')}</div>}>
            <Crash>
              <MapView />
            </Crash>
          </Suspense>
          {sn && last > 0 && (
            <div className="dover">
              <Crash key={panes[last].key}>
              <PaneView key={panes[last].key} pane={panes[last]} k={last} color={pal[last % pal.length]} narrow={false} desk />
              </Crash>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** Desktop: things that used to switch tabs now show the right pane. */
export function deskFollow(v: string) {
  if (v === 'map') reveal('map')
  else if (v === 'pages') reveal('notes')
  else if (v === 'search') {
    reveal('notes')
    setDesk({ search: true })
  } else if (v === 'tree') setDesk({ treeHidden: false })
  return getState().view
}
