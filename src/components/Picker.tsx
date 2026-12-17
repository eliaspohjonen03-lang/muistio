import { useEffect, useRef, useState } from 'react'
import { api, type QuickHit } from '../api'
import { useT } from '../i18n'
import { getState } from '../state/store'
import { G } from '../state/graph'
import { openOnly } from '../state/actions'
import { ModalShell } from './Modals'
import type { ModalSpec } from '../state/modals'

type M = Extract<ModalSpec, { kind: 'picker' }>

/** Page search by name: Ctrl+P, [[, ![[, attach existing, move. */
export function Picker({ m }: { m: M }) {
  const t = useT()
  const [q, setQ] = useState(m.query ?? '')
  const [hits, setHits] = useState<QuickHit[]>([])
  const [sel, setSel] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let live = true
    const h = setTimeout(
      () =>
        api
          .quick(q)
          .then((r) => {
            if (!live) return
            const s = getState()
            const g = new G(s.graph, s.theme)
            let out = r
            if (m.host) {
              const host = m.host
              if (m.mode === 'attach' || m.mode === 'embed' || m.mode === 'inline') {
                // no cycles: not the page itself, its ancestors or its current subpages
                const bad = g.ancestorsAll(host)
                bad.add(host)
                g.kids(host).forEach((k) => bad.add(k))
                out = r.filter((x) => !bad.has(x.id))
              } else if (m.mode === 'move') {
                const bad = g.descendants(host)
                bad.add(host)
                out = r.filter((x) => !bad.has(x.id))
              } else out = r.filter((x) => x.id !== host)
            }
            setHits(out.slice(0, 30))
            setSel(0)
          })
          .catch(() => {}),
      q ? 60 : 0,
    )
    return () => {
      live = false
      clearTimeout(h)
    }
  }, [q, m.host, m.mode])

  const name = q.trim()
  const canCreate = (m.mode === 'link' || m.mode === 'inline' || m.mode === 'embed') && !!name && !hits.some((h) => h.title.toLowerCase() === name.toLowerCase())
  const count = hits.length + (canCreate ? 1 : 0)

  const choose = (i: number) => {
    if (i < hits.length) {
      const id = hits[i].id
      if (m.mode === 'quick') openOnly(id)
      m.resolve({ id })
    } else if (canCreate) m.resolve({ create: name })
  }

  useEffect(() => {
    listRef.current?.querySelector('.sel')?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  return (
    <ModalShell title={t('picker.' + m.mode)} onClose={() => m.resolve(null)}>
      <input
        className="inp"
        autoFocus
        // a prefilled search (e.g. the selected text) is replaced by what is typed
        onFocus={(e) => e.currentTarget.select()}
        value={q}
        placeholder={t('picker.placeholder')}
        aria-label={t('picker.placeholder')}
        role="combobox"
        aria-expanded="true"
        aria-controls="picker-list"
        aria-activedescendant={count ? `pk-${sel}` : undefined}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setSel((s) => Math.min(count - 1, s + 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setSel((s) => Math.max(0, s - 1))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            if (count) choose(sel)
          }
        }}
      />
      <div className="pkl" id="picker-list" role="listbox" ref={listRef}>
        {m.mode === 'move' && (
          <button className="pki" onClick={() => m.resolve({ top: true })}>
            <b>{t('newPage.topLevel')}</b>
          </button>
        )}
        {hits.map((h, i) => (
          <button key={h.id} id={`pk-${i}`} role="option" aria-selected={i === sel} className={'pki' + (i === sel ? ' sel' : '')} onMouseMove={() => setSel(i)} onClick={() => choose(i)}>
            <span>{h.title}</span>
            {h.path.length > 0 && <small>{h.path.join(' › ')}</small>}
          </button>
        ))}
        {canCreate && (
          <button
            id={`pk-${hits.length}`}
            role="option"
            aria-selected={sel === hits.length}
            className={'pki' + (sel === hits.length ? ' sel' : '')}
            onMouseMove={() => setSel(hits.length)}
            onClick={() => choose(hits.length)}
          >
            <b>{t('picker.create')}</b> {name}
          </button>
        )}
        {!count && <div className="note-s" style={{ padding: 10 }}>{t('picker.noHits')}</div>}
      </div>
    </ModalShell>
  )
}
