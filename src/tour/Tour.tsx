// The tour's own layer over the real app: a pointer, a caption with the
// controls, and a block on real input while the tour drives the app.
import { useEffect } from 'react'
import { useT } from '../i18n'
import { ctl, setTour, tourState, useTour } from './engine'
import { endTour, STEP_KEYS } from './script'

export function Tour() {
  const t = useT()
  const s = useTour()

  useEffect(() => {
    if (!s.on) return
    const mine = (e: Event) => !!(e.target as Element | null)?.closest?.('.tour-ui')
    const block = (e: Event) => {
      if (!e.isTrusted || mine(e)) return
      if (e.type === 'keydown') {
        const k = (e as KeyboardEvent).key
        if (k === 'Escape') endTour()
        else if (k === ' ' && !tourState().done) setTour({ paused: !tourState().paused })
      }
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    const types = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'keydown', 'keyup', 'keypress', 'dragstart', 'touchstart', 'paste', 'drop']
    types.forEach((ty) => window.addEventListener(ty, block, true))
    return () => types.forEach((ty) => window.removeEventListener(ty, block, true))
  }, [s.on])

  if (!s.on) return null
  const c = s.cursor
  return (
    <>
      {c.show && (
        <div className="tour-cur" style={{ left: c.x, top: c.y }} aria-hidden="true">
          <span key={c.click} className={c.click ? 'tour-rip' : undefined} />
          <svg width="24" height="28" viewBox="0 0 22 26" style={{ transform: c.down ? 'scale(.86)' : undefined }}>
            <path d="M3 2l15 12-7 1 4 8-3 1.5-4-8-5 5z" fill="#fff" stroke="#111" strokeWidth="1.6" strokeLinejoin="round" />
          </svg>
        </div>
      )}
      {s.done && <div className="tour-dim" />}
      <section className={'tour-ui tour-card' + (s.done ? ' done' : '')} role="dialog" aria-label={t('tour.label')} aria-live="polite">
        {!s.done && (
          <div className="tour-dots" aria-hidden="true">
            {STEP_KEYS.map((k, i) => (
              <span key={k} className={i === s.step ? 'on' : i < s.step ? 'past' : ''} />
            ))}
          </div>
        )}
        {!s.done && s.total > 0 && <div className="tour-n">{t('tour.n', { n: Math.min(s.step + 1, s.total), of: s.total })}</div>}
        <h2>{s.title}</h2>
        {s.body && <p>{s.body}</p>}
        <div className="tour-acts">
          {s.done ? (
            <button className="btn" autoFocus onClick={() => endTour()}>
              {t('tour.finish')}
            </button>
          ) : (
            <>
              <button className="btn ghost" onClick={() => endTour()}>
                {t('tour.skip')}
              </button>
              <span className="grow" />
              <button className="btn ghost" onClick={() => setTour({ paused: !s.paused })}>
                {s.paused ? t('tour.resume') : t('tour.pause')}
              </button>
              <button
                className="btn"
                onClick={() => {
                  ctl.ff = true
                  setTour({ paused: false })
                }}
              >
                {t('tour.next')}
              </button>
            </>
          )}
        </div>
      </section>
    </>
  )
}
