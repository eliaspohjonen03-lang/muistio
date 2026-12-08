import { useEffect, useRef, useState } from 'react'

export interface CtxItem {
  label: string
  run: () => void
}

/** A small menu at the pointer (right click). Closes on Escape, on a click outside, and after a choice. */
export function CtxMenu({ x, y, label, items, onClose }: { x: number; y: number; label: string; items: CtxItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  useEffect(() => {
    const el = ref.current
    if (el) {
      const r = el.getBoundingClientRect()
      setPos({ left: Math.max(4, Math.min(x, innerWidth - r.width - 4)), top: Math.max(4, Math.min(y, innerHeight - r.height - 4)) })
      el.querySelector('button')?.focus()
    }
    const off = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    const t = setTimeout(() => {
      document.addEventListener('pointerdown', off, true)
      document.addEventListener('keydown', key, true)
    }, 0)
    return () => {
      clearTimeout(t)
      document.removeEventListener('pointerdown', off, true)
      document.removeEventListener('keydown', key, true)
    }
  }, [x, y, onClose])
  return (
    <div
      className="ctxmenu"
      role="menu"
      ref={ref}
      style={pos}
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const bs = [...(ref.current?.querySelectorAll('button') ?? [])]
        const i = bs.indexOf(document.activeElement as HTMLButtonElement)
        bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length]?.focus()
      }}
    >
      {items.map((it) => (
        <button
          key={it.label}
          role="menuitem"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onClose()
            it.run()
          }}
        >
          {it.label}
        </button>
      ))}
    </div>
  )
}
