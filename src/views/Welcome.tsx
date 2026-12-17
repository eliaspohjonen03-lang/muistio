// First run: the look (with a page shown in it), then the notes folder, then the
// tour. Later, when the last folder cannot be opened, only the folder step shows.
import { runTour } from '../tour/script'
import { useState } from 'react'
import { useT } from '../i18n'
import { api, isTauri } from '../api'
import { afterOpen, openProblems, setSettings } from '../state/actions'
import { toast, useStore, setState, getState } from '../state/store'

export async function chooseFolder(title?: string): Promise<string | null> {
  if (!isTauri) return null
  const { open } = await import('@tauri-apps/plugin-dialog')
  const r = await open({ directory: true, multiple: false, title })
  return typeof r === 'string' ? r : null
}

/** A folder inside `dir` (the new notes folder), in the system's own path style. */
const inside = (dir: string, name: string) => {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/'
  return dir.replace(/[\\/]+$/, '') + sep + name
}

/** A page as it looks in the app, drawn with the app's own styles: the theme preview. */
function Sample() {
  const t = useT()
  return (
    <div className="wsample" aria-hidden="true">
      <section className="pane" style={{ ['--pc' as any]: 'var(--tree)' }}>
        <div className="ps">
          <div className="phead dphead">
            <div className="crumb">
              <span className="cs-wrap">
                <span className="cs">{t('tour.c.projects')}</span>
                <span className="sep"> › </span>
              </span>
              <span className="et">{t('tour.c.reno')}</span>
            </div>
          </div>
          <div className="ed">
            <div className="ProseMirror">
              <p>
                {t('tour.c.renoText')} <a className="tgl">#{t('tour.c.tag')}</a>
              </p>
              <p>
                {t('tour.c.funding')} <a className="wl">{t('tour.c.budget')}</a>
              </p>
              <ul>
                <li>
                  <p>{t('tour.c.item1')}</p>
                </li>
                <li>
                  <p>{t('tour.c.item2')}</p>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}

export function Welcome() {
  const t = useT()
  const [path, setPath] = useState('')
  const openError = useStore((s) => s.openError)
  const theme = useStore((s) => s.theme)
  // the look is chosen once, before the first folder
  const [step, setStep] = useState<'look' | 'folder' | 'where'>(() => (getState().settings?.vault ? 'folder' : 'look'))
  const first = !getState().settings?.vault

  const go = async (p: string | null, example = false) => {
    if (!p) return
    try {
      if (example) await api.createExample(p)
      const r = await api.openVault(p)
      setState({ openError: null })
      await afterOpen(r.root)
      openProblems(r.problems)
      if (first && !example) runTour()
    } catch (e) {
      toast(t('common.error', { msg: String(e) }))
    }
  }

  if (step === 'look')
    return (
      <div className="welcome wide">
        <h2>{t('welcome.title')}</h2>
        <p>{t('welcome.lookIntro')}</p>
        <div className="wlooks" role="radiogroup" aria-label={t('settings.theme')}>
          {(['light', 'dark'] as const).map((k) => (
            <button key={k} role="radio" aria-checked={theme === k} className={'wlook' + (theme === k ? ' on' : '')} onClick={() => setSettings({ theme: k })}>
              <b>{t('settings.' + k)}</b>
              <span className="note-s">{t('welcome.look_' + k)}</span>
            </button>
          ))}
        </div>
        <Sample />
        <div className="acts">
          <button className="btn" onClick={() => setStep('folder')}>
            {t('welcome.next')}
          </button>
        </div>
      </div>
    )

  if (step === 'where')
    return (
      <div className="welcome">
        <h2>{t('welcome.newTitle')}</h2>
        <p>{t('welcome.newIntro', { name: t('welcome.folderName') })}</p>
        <div className="acts">
          <button className="btn" onClick={async () => {
            const dir = await chooseFolder(t('welcome.whereTitle'))
            if (dir) go(inside(dir, t('welcome.folderName')))
          }}>
            {t('welcome.chooseWhere')}
          </button>
          <button className="btn ghost" onClick={() => setStep('folder')}>
            {t('common.back')}
          </button>
        </div>
      </div>
    )

  return (
    <div className="welcome">
      <h2>{first ? t('welcome.folderTitle') : t('welcome.title')}</h2>
      <p>{t('welcome.intro')}</p>
      {openError && (
        <p className="warn" role="alert" style={{ whiteSpace: 'pre-wrap' }}>
          {openError}
        </p>
      )}
      {isTauri ? (
        <>
          <div className="wchoices">
            <button className="wchoice" onClick={() => setStep('where')}>
              <b>{t('welcome.create')}</b>
              <span className="note-s">{t('welcome.createHint')}</span>
            </button>
            <button className="wchoice" onClick={async () => go(await chooseFolder(t('welcome.choose')))}>
              <b>{t('welcome.useExisting')}</b>
              <span className="note-s">{t('welcome.useExistingHint')}</span>
            </button>
          </div>
          <div className="acts">
            {first && (
              <button className="btn ghost" onClick={() => setStep('look')}>
                {t('common.back')}
              </button>
            )}
            <button className="btn ghost" onClick={async () => go(await chooseFolder(), true)}>
              {t('welcome.example')}
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            go(path.trim())
          }}
        >
          <label className="lbl" htmlFor="vp">
            {t('welcome.pathLabel')}
          </label>
          <input id="vp" className="inp" value={path} onChange={(e) => setPath(e.target.value)} />
          <div className="acts">
            <button className="btn" type="submit">
              {t('welcome.openPath')}
            </button>
            <button className="btn ghost" type="button" onClick={() => go(path.trim(), true)}>
              {t('welcome.example')}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
