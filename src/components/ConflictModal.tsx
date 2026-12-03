import { useT } from '../i18n'
import { ModalShell } from './Modals'
import type { ModalSpec } from '../state/modals'

type M = Extract<ModalSpec, { kind: 'conflict' }>

/** The file changed on disk while it was being edited: choose which text stays. */
export function ConflictModal({ m }: { m: M }) {
  const t = useT()
  return (
    <ModalShell title={t('pages.conflictTitle')} onClose={() => m.resolve(null)} wide>
      <p style={{ margin: '0 0 10px' }}>{t('pages.conflictText')}</p>
      <div className="cols2">
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <h4 style={{ margin: '0 0 6px' }}>{t('pages.mine')}</h4>
          <pre>{m.mine}</pre>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <h4 style={{ margin: '0 0 6px' }}>{t('pages.disk')}</h4>
          <pre>{m.disk}</pre>
        </div>
      </div>
      <div className="choice" style={{ marginTop: 12 }}>
        <button className="btn" onClick={() => m.resolve('mine')}>
          {t('pages.keepMine')}
        </button>
        <button className="btn ghost" onClick={() => m.resolve('disk')}>
          {t('pages.takeDisk')}
        </button>
      </div>
    </ModalShell>
  )
}
