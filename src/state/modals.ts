// Modal dialogs as promises: `await ask(...)` returns the chosen value.
import { useSyncExternalStore } from 'react'

export type ModalSpec =
  | { kind: 'choice'; title: string; text?: string; options: { value: string; label: string; danger?: boolean }[]; resolve: (v: string | null) => void }
  | { kind: 'prompt'; title: string; label: string; value: string; resolve: (v: string | null) => void }
  | { kind: 'picker'; mode: 'quick' | 'link' | 'inline' | 'embed' | 'attach' | 'move'; host?: string; query?: string; resolve: (v: { id?: string; create?: string; top?: boolean } | null) => void }
  | { kind: 'newPage'; origin: string; parent: string | null; resolve: (v: any) => void }
  | { kind: 'history'; id: string; resolve: (v: any) => void }
  | { kind: 'conflict'; id: string; mine: string; disk: string; resolve: (v: 'mine' | 'disk' | null) => void }
  | { kind: 'drawing'; pageId: string; path: string | null; resolve: (v: { path: string } | null) => void }
  | { kind: 'audio'; pageId: string; resolve: (v: { path: string } | null) => void }
  | { kind: 'howto'; resolve: (v: any) => void }

let stack: ModalSpec[] = []
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())

export function useModals() {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => stack,
  )
}

type Dist<T> = T extends any ? Omit<T, 'resolve'> : never

export function open<T = any>(spec: Dist<ModalSpec>): Promise<T> {
  return new Promise<T>((resolve) => {
    const full = { ...spec, resolve: (v: any) => {
      stack = stack.filter((s) => s !== full)
      emit()
      resolve(v)
    } } as ModalSpec
    stack = [...stack, full]
    emit()
  })
}

export function closeTop() {
  const top = stack[stack.length - 1]
  if (top) top.resolve(null as any)
}

export function anyOpen() {
  return stack.length > 0
}
