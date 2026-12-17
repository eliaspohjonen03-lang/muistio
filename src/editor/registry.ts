// Live editors: lets structural actions save pending text first, and lets the
// pane toolbar act on the editor that is being edited in that pane.
import { createContext, useSyncExternalStore } from 'react'
import type { Editor } from '@tiptap/core'

export interface EdActions {
  pick(kind: 'link' | 'inline'): void
  tag(): void
  webLink(): void
  subpage(): void
  /** adds an existing page as a subpage of the page being edited */
  attach(): void
  fromSelection(): void
  media(kind: 'image' | 'drawing' | 'audio' | 'video'): void
  done(): void
}

export interface Entry {
  id: string
  paneKey: number
  editor: Editor
  flush: () => Promise<void>
  actions: EdActions
  /** a subpage editor inside another editor */
  nested?: boolean
}

const entries = new Set<Entry>()
const active = new Map<number, Entry>()
const subs = new Set<() => void>()
let ver = 0
const emit = () => {
  ver++
  subs.forEach((f) => f())
}

export function register(e: Entry) {
  entries.add(e)
  emit()
  return () => {
    entries.delete(e)
    if (active.get(e.paneKey) === e) active.delete(e.paneKey)
    emit()
  }
}

/** Tells the toolbars that an editor became editable or read-only. */
export function touch() {
  emit()
}

export function setActive(paneKey: number, e: Entry | null) {
  if (e) active.set(paneKey, e)
  else active.delete(paneKey)
  emit()
}

export function getActive(paneKey: number) {
  const a = active.get(paneKey)
  if (a) return a
  // nothing focused yet: an editable page (desktop) still has its toolbar
  for (const e of entries) if (e.paneKey === paneKey && !e.nested && e.editor.isEditable) return e
  return null
}

export function useActive(paneKey: number): Entry | null {
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => ver,
  )
  const a = active.get(paneKey)
  if (a) return a
  // nothing focused yet: an editable page (desktop) still has its toolbar
  for (const e of entries) if (e.paneKey === paneKey && !e.nested && e.editor.isEditable) return e
  return null
}

/** Saves pending edits of a page (all editors showing it). */
export async function flushPage(id: string) {
  await Promise.all([...entries].filter((e) => e.id === id).map((e) => e.flush()))
}

/** Saves pending edits everywhere. Call before structural changes. */
export async function flushAll() {
  await Promise.all([...entries].map((e) => e.flush()))
}

export interface EdContext {
  paneIndex: number
  paneKey: number
  /** ids from the pane's page down to this editor's page, joined by '/' */
  path: string
  pageId: string
}

export const EdCtx = createContext<EdContext>({ paneIndex: 0, paneKey: 0, path: '', pageId: '' })
