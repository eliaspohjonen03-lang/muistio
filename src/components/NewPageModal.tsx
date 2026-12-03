import { useState } from 'react'
import { useT } from '../i18n'
import { getState, setState } from '../state/store'
import { G } from '../state/graph'
import { createFromDialog } from '../state/actions'
import { ModalShell } from './Modals'
import type { ModalSpec } from '../state/modals'

type M = Extract<ModalSpec, { kind: 'newPage' }>
type Loc = 'under' | 'top' | 'tree' | 'map'

/** New page: name and location. Defaults follow the place it was opened from (spec table). */
export function NewPageModal({ m }: { m: M }) {
  const t = useT()
  const s = getState()
  const g = new G(s.graph, s.theme)
  const parent = m.parent && g.has(m.parent) ? m.parent : null
  const origin = m.origin as 'pages' | 'map' | 'tree' | 'search' | 'settings'
  const nameOnly = origin === 'tree'
  const locs: Loc[] = origin === 'map' ? ['top', 'map'] : [...(parent ? (['under'] as Loc[]) : []), 'top', 'tree', 'map']
  const [loc, setLoc] = useState<Loc>(origin === 'map' ? 'top' : parent ? 'under' : 'top')
  const [name, setName] = useState('')
  const submit = () => {
    const n = name.trim() || t('common.untitled')
    m.resolve(true)
    const o = origin === 'search' || origin === 'settings' ? 'pages' : origin
    if (nameOnly || loc === 'tree') setState({ treePlace: { name: n, origin: o }, view: 'tree' })
    else if (loc === 'map') setState({ mapPick: { name: n, origin: o }, view: 'map' })
    else createFromDialog(n, loc === 'under' ? parent : null, o)
  }
  const label = (l: Loc) =>
    l === 'under' ? t('newPage.underPage', { title: g.title(parent!) }) : l === 'top' ? t('newPage.topLevel') : l === 'tree' ? t('newPage.chooseTree') : t('newPage.chooseMap')
  return (
    <ModalShell title={t('newPage.title')} onClose={() => m.resolve(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <label className="lbl" htmlFor="np-name">
          {t('newPage.name')}
        </label>
        <input id="np-name" className="inp" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t('common.untitled')} />
        {!nameOnly && (
          <fieldset style={{ border: 0, padding: 0, margin: '14px 0 0' }}>
            <legend className="lbl">{t('newPage.location')}</legend>
            <div className="choice" style={{ marginTop: 4 }} role="radiogroup">
              {locs.map((l) => (
                <button type="button" key={l} role="radio" aria-checked={loc === l} className={'btn' + (loc === l ? '' : ' ghost')} onClick={() => setLoc(l)}>
                  {label(l)}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
          <button type="button" className="btn ghost" onClick={() => m.resolve(null)}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="btn">
            {nameOnly || loc === 'tree' ? t('newPage.continue') : t('newPage.create')}
          </button>
        </div>
      </form>
    </ModalShell>
  )
}
