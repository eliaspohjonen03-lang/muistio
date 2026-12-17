import { runTour } from '../tour/script'
import { useEffect, useState } from 'react'
import { useT } from '../i18n'
import { useStore, toast } from '../state/store'
import { api, isTauri, type TrashItem } from '../api'
import { setSettings, afterOpen, reloadGraph } from '../state/actions'
import { open as openModal } from '../state/modals'
import { chooseFolder } from './Welcome'
import { check } from '../state/updates'

const DAYS = [7, 14, 30, 60, 90, 365]

export function SettingsView() {
  const t = useT()
  const s = useStore((x) => x.settings)
  const theme = useStore((x) => x.theme)
  const lang = useStore((x) => x.lang)
  const vault = useStore((x) => x.vault)
  const version = useStore((x) => x.version)
  const gv = useStore((x) => x.graphVer)
  const [trash, setTrash] = useState<TrashItem[]>([])
  const loadTrash = () => api.trash().then(setTrash).catch(() => setTrash([]))
  useEffect(() => {
    loadTrash()
  }, [gv])
  if (!s) return null
  const fmt = (iso: string) => new Date(iso).toLocaleString(lang === 'fi' ? 'fi-FI' : 'en-GB')
  return (
    <div className="view">
      <div className="wrap settings">
        <h2 style={{ font: '700 30px var(--fh)', margin: '4px 0 14px' }}>{t('settings.title')}</h2>
        <section>
          <h3>{t('settings.theme')}</h3>
          <div className="seg" role="group" aria-label={t('settings.theme')} style={{ display: 'inline-flex' }}>
            <button aria-pressed={theme === 'light'} onClick={() => setSettings({ theme: 'light' })}>
              {t('settings.light')}
            </button>
            <button aria-pressed={theme === 'dark'} onClick={() => setSettings({ theme: 'dark' })}>
              {t('settings.dark')}
            </button>
          </div>
          <h3 style={{ marginTop: 14 }}>
            <label htmlFor="lang">{t('settings.lang')}</label>
          </h3>
          <select id="lang" value={lang} onChange={(e) => setSettings({ lang: e.target.value })}>
            <option value="fi">Suomi</option>
            <option value="en">English</option>
          </select>
        </section>
        <section>
          <h3>{t('settings.vault')}</h3>
          <div className="note-s" style={{ wordBreak: 'break-all', fontFamily: 'var(--mono)' }}>
            {vault}
          </div>
          <div className="acts">
            {isTauri && (
              <button
                className="btn ghost"
                onClick={async () => {
                  const p = await chooseFolder()
                  if (!p) return
                  try {
                    const r = await api.openVault(p)
                    await afterOpen(r.root)
                  } catch (e) {
                    toast(t('common.error', { msg: String(e) }))
                  }
                }}
              >
                {t('settings.change')}
              </button>
            )}
            <button className="btn ghost" onClick={() => openModal({ kind: 'howto' })}>
              {t('settings.howSaved')}
            </button>
            <button className="btn ghost" title={t('tour.showHint')} onClick={() => runTour()}>
              {t('tour.show')}
            </button>
            <button
              className="btn ghost"
              onClick={async () => {
                await api.rebuildIndex()
                await reloadGraph()
                toast(t('settings.rebuilt'))
              }}
            >
              {t('settings.rebuild')}
            </button>
          </div>
        </section>
        <section>
          <h3>{t('settings.trash')}</h3>
          {trash.length === 0 && <div className="note-s">{t('settings.trashEmpty')}</div>}
          {trash.map((it) => (
            <div className="trow" key={it.entry}>
              <span className="grow">
                <b>{it.title}</b>{' '}
                <span className="note-s">
                  {t('settings.deletedAt', { t: fmt(it.deletedAt) })}
                  {it.pages.length > 1 ? ` · ${t('pages.nSubpages', { n: it.pages.length - 1 })}` : ''}
                </span>
              </span>
              <button
                className="ib"
                onClick={async () => {
                  try {
                    await api.restore(it.entry)
                    await reloadGraph()
                    loadTrash()
                  } catch (e) {
                    toast(t('common.error', { msg: String(e) }))
                  }
                }}
              >
                {t('common.restore')}
              </button>
              <button
                className="ib"
                onClick={async () => {
                  const ok = await openModal<string | null>({ kind: 'choice', title: `${t('settings.purge')}: ${it.title}?`, options: [{ value: 'y', label: t('settings.purge'), danger: true }] })
                  if (!ok) return
                  await api.purge(it.entry)
                  loadTrash()
                }}
              >
                {t('settings.purge')}
              </button>
            </div>
          ))}
          <div className="acts">
            {trash.length > 0 && (
              <button
                className="btn ghost"
                onClick={async () => {
                  const ok = await openModal<string | null>({ kind: 'choice', title: `${t('settings.emptyTrash')}?`, options: [{ value: 'y', label: t('settings.emptyTrash'), danger: true }] })
                  if (!ok) return
                  await api.emptyTrash()
                  loadTrash()
                }}
              >
                {t('settings.emptyTrash')}
              </button>
            )}
            <label className="note-s" htmlFor="tdays">
              {t('settings.keep')}
            </label>
            <select id="tdays" value={s.trashDays} onChange={(e) => setSettings({ trashDays: +e.target.value })}>
              {DAYS.map((d) => (
                <option key={d} value={d}>
                  {t('settings.days', { n: d })}
                </option>
              ))}
            </select>
          </div>
        </section>
        <section>
          <h3>
            <label htmlFor="hdays">{t('settings.historyKeep')}</label>
          </h3>
          <select id="hdays" value={s.historyDays} onChange={(e) => setSettings({ historyDays: +e.target.value })}>
            {DAYS.map((d) => (
              <option key={d} value={d}>
                {t('settings.days', { n: d })}
              </option>
            ))}
          </select>
        </section>
        <section>
          <h3>{t('settings.version', { v: version })}</h3>
          {isTauri ? (
            <button className="btn ghost" onClick={() => check(true)}>
              {t('settings.checkUpdates')}
            </button>
          ) : (
            <div className="note-s">{t('settings.updatesOnlyApp')}</div>
          )}
          <p className="note-s">{t('settings.privacy')}</p>
        </section>
        <section>
          <h3>{t('settings.devices')}</h3>
          <div className="note-s">{t('settings.devicesV2')}</div>
        </section>
      </div>
    </div>
  )
}
