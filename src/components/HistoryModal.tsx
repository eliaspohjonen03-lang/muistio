import { useEffect, useMemo, useState } from 'react'
import { diffLines } from 'diff'
import { api, type Version } from '../api'
import { useT } from '../i18n'
import { useStore, toast } from '../state/store'
import { ModalShell } from './Modals'
import { flushPage } from '../editor/registry'
import { reloadGraph } from '../state/actions'
import type { ModalSpec } from '../state/modals'

type M = Extract<ModalSpec, { kind: 'history' }>

/** Saved versions of one page: preview, differences to the current text, restore. */
export function HistoryModal({ m }: { m: M }) {
  const t = useT()
  const lang = useStore((s) => s.lang)
  const [list, setList] = useState<Version[] | null>(null)
  const [current, setCurrent] = useState('')
  const [sel, setSel] = useState<string | null>(null)
  const [text, setText] = useState<string | null>(null)
  const [mode, setMode] = useState<'diff' | 'preview'>('diff')
  const fmt = (iso: string) => new Date(iso).toLocaleString(lang === 'fi' ? 'fi-FI' : 'en-GB')

  useEffect(() => {
    let live = true
    ;(async () => {
      await flushPage(m.id)
      const [vs, pg] = await Promise.all([api.history(m.id), api.page(m.id)])
      if (!live) return
      setCurrent(pg.body)
      setList(vs)
      if (vs.length) setSel(vs[0].version)
    })().catch(() => live && setList([]))
    return () => {
      live = false
    }
  }, [m.id])

  useEffect(() => {
    if (!sel) return setText(null)
    let live = true
    api.historyGet(m.id, sel).then((v) => live && setText(v.body))
    return () => {
      live = false
    }
  }, [m.id, sel])

  // link markup shows the page name instead of the internal id
  const show = (s: string) => s.replace(/(!?)\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1[[$2]]')
  const parts = useMemo(() => (text === null ? [] : diffLines(show(current), show(text))), [text, current])

  const restore = async () => {
    if (!sel) return
    await flushPage(m.id)
    await api.historyRestore(m.id, sel)
    await reloadGraph()
    toast(t('history.restored'))
    m.resolve(true)
  }

  return (
    <ModalShell title={t('history.title')} onClose={() => m.resolve(null)} wide>
      {list && !list.length ? (
        <p>{t('history.none')}</p>
      ) : (
        <div className="hist">
          <div className="vl" role="listbox" aria-label={t('history.title')}>
            {(list ?? []).map((v) => (
              <button
                key={v.version}
                role="option"
                aria-selected={sel === v.version}
                className={sel === v.version ? 'on' : ''}
                onClick={() => setSel(v.version)}
              >
                {fmt(v.time)}
              </button>
            ))}
          </div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              minHeight: 0,
              gap: 8,
            }}
          >
            <div className="seg" role="tablist" style={{ alignSelf: 'flex-start' }}>
              <button role="tab" aria-selected={mode === 'diff'} className={mode === 'diff' ? 'on' : ''} onClick={() => setMode('diff')}>
                {t('history.diff')}
              </button>
              <button role="tab" aria-selected={mode === 'preview'} className={mode === 'preview' ? 'on' : ''} onClick={() => setMode('preview')}>
                {t('history.preview')}
              </button>
            </div>
            <div className="pv" data-testid="history-view">
              {text === null
                ? null
                : mode === 'preview'
                  ? show(text)
                  : parts.map((p, i) => (
                      // what restoring would change: added lines come back, removed lines go away
                      <span key={i} className={p.added ? 'diff-add' : p.removed ? 'diff-del' : undefined}>
                        {p.value}
                      </span>
                    ))}
            </div>
            <div className="choice" style={{ alignSelf: 'flex-start' }}>
              <button className="btn" disabled={!sel} onClick={restore}>
                {t('history.restore')}
              </button>
            </div>
          </div>
        </div>
      )}
    </ModalShell>
  )
}
