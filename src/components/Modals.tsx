import { useEffect, useRef, lazy, Suspense } from 'react'
import { useModals, type ModalSpec } from '../state/modals'
import { useT } from '../i18n'
import { Picker } from './Picker'
import { NewPageModal } from './NewPageModal'
import { HistoryModal } from './HistoryModal'
import { ConflictModal } from './ConflictModal'
import { AudioModal } from './AudioModal'
import { HowTo } from './HowTo'

const DrawingModal = lazy(() => import('./DrawingModal'))

/** Shell with focus trap-lite: focuses the first control, Esc closes. */
export function ModalShell({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const el = ref.current
    const f = el?.querySelector<HTMLElement>('[autofocus], input, select, textarea, button:not(.mclose)')
    f?.focus()
    return () => prev?.focus?.()
  }, [])
  return (
    <div
      className="modal"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      <div className={'mbox' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="mh">
          <h2>{title}</h2>
          <button className="ib mclose" aria-label={t('common.close')} onClick={onClose}>
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

function Choice({ m }: { m: Extract<ModalSpec, { kind: 'choice' }> }) {
  const t = useT()
  return (
    <ModalShell title={m.title} onClose={() => m.resolve(null)}>
      {m.text && <p style={{ margin: '0 0 8px' }}>{m.text}</p>}
      <div className="choice">
        {m.options.map((o) => (
          <button key={o.value} className={'btn' + (o.danger ? ' danger' : ' ghost')} onClick={() => m.resolve(o.value)}>
            {o.label}
          </button>
        ))}
        <button className="btn ghost" onClick={() => m.resolve(null)}>
          {t('common.cancel')}
        </button>
      </div>
    </ModalShell>
  )
}

function Prompt({ m }: { m: Extract<ModalSpec, { kind: 'prompt' }> }) {
  const t = useT()
  const ref = useRef<HTMLInputElement>(null)
  return (
    <ModalShell title={m.title} onClose={() => m.resolve(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          m.resolve(ref.current?.value ?? '')
        }}
      >
        <label className="lbl" htmlFor="prompt-in">
          {m.label}
        </label>
        <input id="prompt-in" ref={ref} className="inp" defaultValue={m.value} autoFocus />
        <div className="acts">
          <span className="grow" />
          <button className="btn" type="submit">
            {t('common.ok')}
          </button>
        </div>
      </form>
    </ModalShell>
  )
}

export function Modals() {
  const stack = useModals()
  return (
    <>
      {stack.map((m, i) => {
        switch (m.kind) {
          case 'choice':
            return <Choice key={i} m={m} />
          case 'prompt':
            return <Prompt key={i} m={m} />
          case 'picker':
            return <Picker key={i} m={m} />
          case 'newPage':
            return <NewPageModal key={i} m={m} />
          case 'history':
            return <HistoryModal key={i} m={m} />
          case 'conflict':
            return <ConflictModal key={i} m={m} />
          case 'audio':
            return <AudioModal key={i} m={m} />
          case 'howto':
            return <HowTo key={i} m={m} />
          case 'drawing':
            return (
              <Suspense key={i} fallback={null}>
                <DrawingModal m={m} />
              </Suspense>
            )
        }
      })}
    </>
  )
}
