import { useT } from '../i18n'
import { ModalShell } from './Modals'
import type { ModalSpec } from '../state/modals'

const TREE = `Muistiinpanot/
  .muistikartta/                 vault.json, asettelu.json,
                                 changes/, history/, trash/
  Projektit/
    Projektit.md
    Mökkiremontti/
      Mökkiremontti.md
      Aikataulu.md
      Sähkösuunnitelma.md
      _liitteet/
        k7f3q2wzab-sahkokaavio.excalidraw.svg
  Ruotsin kieli.md`

const EXAMPLE = `---
id: m0k1r3m0nt
title: Mökkiremontti
created: 2026-12-03T10:12:00+02:00
modified: 2026-12-03T11:40:00+02:00
---
Kesän 2027 iso remontti #mökki. Rahoitus: [[b4d9x0mm2k|Budjetti 2027]].

![[k7f3q2wzab|Sähkösuunnitelma]]

![[a1k4t4ul00|Aikataulu]]
`

export function HowTo({ m }: { m: Extract<ModalSpec, { kind: 'howto' }> }) {
  const t = useT()
  return (
    <ModalShell title={t('howto.title')} onClose={() => m.resolve(null)}>
      <div className="howto" style={{ overflow: 'auto' }}>
        <p>{t('howto.p1')}</p>
        <p>{t('howto.p2')}</p>
        <p>{t('howto.p3')}</p>
        <div className="lbl">{t('howto.tree')}</div>
        <pre>{TREE}</pre>
        <div className="lbl">{t('howto.example')}</div>
        <pre>{EXAMPLE}</pre>
      </div>
    </ModalShell>
  )
}
