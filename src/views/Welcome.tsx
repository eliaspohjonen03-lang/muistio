import { useState } from 'react'
import { useT } from '../i18n'
import { api, isTauri } from '../api'
import { afterOpen, openProblems } from '../state/actions'
import { toast, useStore, setState } from '../state/store'

export async function chooseFolder(): Promise<string | null> {
  if (!isTauri) return null
  const { open } = await import('@tauri-apps/plugin-dialog')
  const r = await open({ directory: true, multiple: false })
  return typeof r === 'string' ? r : null
}

export function Welcome() {
  const t = useT()
  const [path, setPath] = useState('')
  const openError = useStore((s) => s.openError)
  const go = async (p: string | null, example = false) => {
    if (!p) return
    try {
      if (example) await api.createExample(p)
      const r = await api.openVault(p)
      setState({ openError: null })
      await afterOpen(r.root)
      openProblems(r.problems)
    } catch (e) {
      toast(t('common.error', { msg: String(e) }))
    }
  }
  return (
    <div className="welcome">
      <h2>{t('welcome.title')}</h2>
      <p>{t('welcome.intro')}</p>
      {openError && (
        <p className="warn" role="alert" style={{ whiteSpace: 'pre-wrap' }}>
          {openError}
        </p>
      )}
      {isTauri ? (
        <div className="acts">
          <button className="btn" onClick={async () => go(await chooseFolder())}>
            {t('welcome.choose')}
          </button>
          <button className="btn ghost" onClick={async () => go(await chooseFolder(), true)}>
            {t('welcome.example')}
          </button>
        </div>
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
