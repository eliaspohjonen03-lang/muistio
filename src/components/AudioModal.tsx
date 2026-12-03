import { useEffect, useRef, useState } from 'react'
import { api, blobToBase64 } from '../api'
import { useT } from '../i18n'
import { toast } from '../state/store'
import { ModalShell } from './Modals'
import type { ModalSpec } from '../state/modals'

type M = Extract<ModalSpec, { kind: 'audio' }>

/** Recording format: .m4a (AAC) where the WebView supports it, otherwise Opus. */
function pickFormat(): { mime: string; ext: string } | null {
  const R = (window as any).MediaRecorder
  if (!R) return null
  const cands: [string, string][] = [
    ['audio/mp4;codecs=mp4a.40.2', 'm4a'],
    ['audio/mp4', 'm4a'],
    ['audio/ogg;codecs=opus', 'ogg'],
    ['audio/webm;codecs=opus', 'weba'],
  ]
  for (const [mime, ext] of cands) if (R.isTypeSupported?.(mime)) return { mime, ext }
  return null
}

export function AudioModal({ m }: { m: M }) {
  const t = useT()
  const [rec, setRec] = useState<MediaRecorder | null>(null)
  const [secs, setSecs] = useState(0)
  const [busy, setBusy] = useState(false)
  const chunks = useRef<Blob[]>([])
  const stream = useRef<MediaStream | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(
    () => () => {
      stream.current?.getTracks().forEach((tr) => tr.stop())
    },
    [],
  )

  const upload = async (blob: Blob, name: string) => {
    setBusy(true)
    try {
      const { path } = await api.addAttachment(m.pageId, name, await blobToBase64(blob))
      m.resolve({ path })
    } catch (e: any) {
      toast(t('common.error', { msg: String(e?.message ?? e) }))
    } finally {
      setBusy(false)
    }
  }

  const start = async () => {
    const fmt = pickFormat()
    let s: MediaStream
    try {
      if (!fmt) throw new Error('MediaRecorder')
      s = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      toast(t('attach.noMic'))
      return
    }
    stream.current = s
    const r = new MediaRecorder(s, { mimeType: fmt!.mime })
    chunks.current = []
    r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data)
    r.onstop = () => {
      s.getTracks().forEach((tr) => tr.stop())
      const blob = new Blob(chunks.current, { type: fmt!.mime.split(';')[0] })
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.')
      upload(blob, `${t('media.audio')} ${stamp}.${fmt!.ext}`)
    }
    r.start(500)
    setRec(r)
    const t0 = Date.now()
    // live level meter
    const ctx = new AudioContext()
    const an = ctx.createAnalyser()
    an.fftSize = 512
    ctx.createMediaStreamSource(s).connect(an)
    const buf = new Uint8Array(an.fftSize)
    const levels: number[] = []
    const draw = () => {
      if (r.state !== 'recording') {
        ctx.close()
        return
      }
      setSecs(Math.floor((Date.now() - t0) / 1000))
      an.getByteTimeDomainData(buf)
      let peak = 0
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128) / 128)
      levels.push(peak)
      const c = canvas.current
      if (c) {
        const g = c.getContext('2d')!
        const w = (c.width = c.clientWidth * devicePixelRatio)
        const h = (c.height = c.clientHeight * devicePixelRatio)
        g.clearRect(0, 0, w, h)
        g.fillStyle = getComputedStyle(c).color
        const bw = 3 * devicePixelRatio
        const n = Math.floor(w / (bw * 1.6))
        const show = levels.slice(-n)
        show.forEach((lv, i) => {
          const bh = Math.max(2, lv * h)
          g.fillRect(i * bw * 1.6, (h - bh) / 2, bw, bh)
        })
      }
      requestAnimationFrame(draw)
    }
    draw()
  }

  return (
    <ModalShell title={t('attach.audioTitle')} onClose={() => (rec?.state === 'recording' ? null : m.resolve(null))}>
      <canvas ref={canvas} className="wave" style={{ color: 'var(--link)', margin: '8px 0' }} aria-hidden="true" />
      <div className="note-s" role="status" style={{ minHeight: 22 }}>
        {rec?.state === 'recording' ? t('attach.recording', { s: secs }) : ''}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
        {rec?.state === 'recording' ? (
          <button className="btn danger" onClick={() => rec.stop()}>
            ■ {t('attach.stop')}
          </button>
        ) : (
          <button className="btn" onClick={start} disabled={busy}>
            ● {t('attach.record')}
          </button>
        )}
        <label className="btn ghost" style={{ display: 'inline-flex', alignItems: 'center' }}>
          {t('attach.fromFile')}
          <input
            type="file"
            accept="audio/*,.m4a,.opus,.ogg,.mp3,.wav"
            hidden
            disabled={busy || rec?.state === 'recording'}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) upload(f, f.name)
            }}
          />
        </label>
      </div>
    </ModalShell>
  )
}
