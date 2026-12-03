import { useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'

const peaksCache = new Map<string, number[]>()

async function peaksOf(url: string, n = 160): Promise<number[]> {
  const hit = peaksCache.get(url)
  if (hit) return hit
  const buf = await (await fetch(url)).arrayBuffer()
  const ctx = new OfflineAudioContext(1, 1, 44100)
  const audio = await ctx.decodeAudioData(buf)
  const ch = audio.getChannelData(0)
  const step = Math.max(1, Math.floor(ch.length / n))
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    let m = 0
    for (let j = i * step; j < Math.min(ch.length, (i + 1) * step); j += 16) m = Math.max(m, Math.abs(ch[j]))
    out.push(m)
  }
  const max = Math.max(0.01, ...out)
  const norm = out.map((v) => v / max)
  peaksCache.set(url, norm)
  return norm
}

/** Audio with a waveform: click the waveform to seek. */
export function AudioPlayer({ src, label }: { src: string; label: string }) {
  const t = useT()
  const audio = useRef<HTMLAudioElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [peaks, setPeaks] = useState<number[] | null>(null)
  const [playing, setPlaying] = useState(false)
  const [pos, setPos] = useState(0)

  useEffect(() => {
    let live = true
    peaksOf(src)
      .then((p) => live && setPeaks(p))
      .catch(() => live && setPeaks([]))
    return () => {
      live = false
    }
  }, [src])

  useEffect(() => {
    const c = canvas.current
    if (!c || !peaks) return
    const g = c.getContext('2d')!
    const w = (c.width = c.clientWidth * devicePixelRatio)
    const h = (c.height = c.clientHeight * devicePixelRatio)
    g.clearRect(0, 0, w, h)
    const col = getComputedStyle(c)
    const bw = w / Math.max(1, peaks.length)
    peaks.forEach((p, i) => {
      g.fillStyle = i / peaks.length <= pos ? col.color : col.borderTopColor
      const bh = Math.max(2 * devicePixelRatio, p * h * 0.95)
      g.fillRect(i * bw + bw * 0.15, (h - bh) / 2, bw * 0.7, bh)
    })
  }, [peaks, pos])

  return (
    <div className="audio-row">
      <button
        aria-label={playing ? t('attach.stop') : label}
        onClick={() => {
          const a = audio.current
          if (!a) return
          if (a.paused) a.play()
          else a.pause()
        }}
      >
        {playing ? '❚❚' : '▶'}
      </button>
      {peaks && peaks.length ? (
        <canvas
          ref={canvas}
          className="wave"
          style={{ color: 'var(--link)', borderTop: '0 solid var(--line)' }}
          role="slider"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pos * 100)}
          tabIndex={0}
          onClick={(e) => {
            const a = audio.current
            if (!a || !a.duration) return
            const r = e.currentTarget.getBoundingClientRect()
            a.currentTime = ((e.clientX - r.left) / r.width) * a.duration
          }}
          onKeyDown={(e) => {
            const a = audio.current
            if (!a) return
            if (e.key === 'ArrowRight') a.currentTime += 5
            else if (e.key === 'ArrowLeft') a.currentTime -= 5
          }}
        />
      ) : (
        <span className="grow" />
      )}
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => {
          const a = e.currentTarget
          setPos(a.duration ? a.currentTime / a.duration : 0)
        }}
        style={peaks && peaks.length ? { display: 'none' } : { width: '100%' }}
        controls={!(peaks && peaks.length)}
      />
    </div>
  )
}
