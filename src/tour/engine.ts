// The tour drives the real app: real buttons are clicked, real rows dragged and
// real text typed, so it shows the interface as it is today. Only the pointer
// and the caption are the tour's own. Real input is held back while it runs.
import { useSyncExternalStore } from 'react'
import type { Editor } from '@tiptap/core'

export interface Cursor {
  x: number
  y: number
  show: boolean
  /** bumped on every click: replays the ripple */
  click: number
  down: boolean
}
export interface TourState {
  on: boolean
  step: number
  total: number
  title: string
  body: string
  paused: boolean
  done: boolean
  cursor: Cursor
}

let st: TourState = { on: false, step: 0, total: 0, title: '', body: '', paused: false, done: false, cursor: { x: 0, y: 0, show: false, click: 0, down: false } }
const subs = new Set<() => void>()
export const tourState = () => st
export function setTour(p: Partial<TourState>) {
  st = { ...st, ...p }
  subs.forEach((f) => f())
}
export function useTour() {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => st,
  )
}
const setCursor = (c: Partial<Cursor>) => setTour({ cursor: { ...st.cursor, ...c } })

export class Abort extends Error {}

/** Pause, fast forward to the end of the step (Next) and stop. */
export const ctl = { aborted: false, ff: false }
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

const tick = () => new Promise((r) => setTimeout(r, 40))
export async function wait(ms: number) {
  let left = ms
  for (;;) {
    if (ctl.aborted) throw new Abort()
    if (ctl.ff || left <= 0) return
    await tick()
    if (!st.paused) left -= 40
  }
}

/** Waits for an element (the app may still be rendering it). */
export async function q<T extends HTMLElement = HTMLElement>(find: string | (() => T | null | undefined), ms = 5000): Promise<T> {
  const f = typeof find === 'string' ? () => document.querySelector<T>(find) : find
  for (let left = ms; ; left -= 40) {
    if (ctl.aborted) throw new Abort()
    const el = f()
    if (el && el.isConnected) return el
    if (left <= 0) throw new Error('tour: not found: ' + (typeof find === 'string' ? find : 'element'))
    await tick()
  }
}

type Target = HTMLElement | { x: number; y: number }
function at(t: Target, ax = 0.5, ay = 0.5) {
  if (!(t instanceof HTMLElement)) return t
  const r = t.getBoundingClientRect()
  return { x: r.left + r.width * ax, y: r.top + r.height * ay }
}

/** Moves the tour's pointer; it glides there in 600 ms. */
export async function moveTo(t: Target, ax = 0.5, ay = 0.5) {
  if (t instanceof HTMLElement) t.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  const p = at(t, ax, ay)
  const moving = st.cursor.show && Math.hypot(p.x - st.cursor.x, p.y - st.cursor.y) > 2
  setCursor({ ...p, show: true })
  if (moving) await wait(still() ? 150 : 650)
}

export const hidePointer = () => setCursor({ show: false })

const mouse = (type: string, p: { x: number; y: number }, extra: MouseEventInit = {}) =>
  new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: p.x, clientY: p.y, button: 0, view: window, ...extra })
const ptr = (type: string, p: { x: number; y: number }, extra: PointerEventInit = {}) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: p.x, clientY: p.y, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true, view: window, ...extra })

/** What to point at: found again right before acting, as the app may have drawn it anew meanwhile. */
export type Find = string | (() => HTMLElement | null | undefined)

/** Points at an element and clicks it the way a person would. */
export async function click(find: Find) {
  await moveTo(await q(find))
  await wait(150)
  const el = await q(find)
  const p = at(el)
  setCursor({ click: st.cursor.click + 1 })
  el.dispatchEvent(mouse('mousedown', p))
  el.dispatchEvent(mouse('mouseup', p))
  el.click()
  await wait(350)
}

export async function rightClick(find: Find) {
  await moveTo(await q(find))
  await wait(150)
  const el = await q(find)
  setCursor({ click: st.cursor.click + 1 })
  el.dispatchEvent(mouse('contextmenu', at(el), { button: 2, buttons: 2 }))
  await wait(500)
}

/** Drags with the mouse from an element to a point; the app sees ordinary pointer events. */
export async function drag(find: Find, to: () => Target, ay = 0.5) {
  await moveTo(await q(find), 0.5, 0.5)
  await wait(200)
  const from = await q(find)
  const a = at(from, 0.5, 0.5)
  setCursor({ down: true })
  from.dispatchEvent(ptr('pointerdown', a))
  const steps = ctl.ff || still() ? 3 : 24
  for (let i = 1; i <= steps; i++) {
    const b = at(to(), 0.5, ay)
    const p = { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps }
    setCursor(p)
    window.dispatchEvent(ptr('pointermove', p))
    await wait(30)
  }
  await wait(250)
  const b = at(to(), 0.5, ay)
  window.dispatchEvent(ptr('pointerup', b, { buttons: 0 }))
  setCursor({ down: false })
  await wait(500)
}

const charDelay = () => (ctl.ff || still() ? 0 : 55 + Math.random() * 45)

/** Types into a text field or a small editable element (page and subpage names, the page picker). */
export async function typeField(el: HTMLElement, text: string) {
  el.focus()
  for (const ch of text) {
    if (ctl.aborted) throw new Abort()
    document.execCommand('insertText', false, ch)
    await wait(charDelay())
  }
}

export function key(el: HTMLElement | Element, k: string, init: KeyboardEventInit = {}) {
  const code = k === ' ' ? 'Space' : k.length === 1 ? 'Key' + k.toUpperCase() : k
  return el.dispatchEvent(new KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true, ...init }))
}

/** The editor of an element showing a page (TipTap keeps it on its element). */
export function editorIn(el: HTMLElement): Editor {
  const pm = el.matches('.tiptap') ? el : el.querySelector<HTMLElement>('.tiptap')
  const ed = (pm as any)?.editor as Editor | undefined
  if (!ed) throw new Error('tour: no editor')
  return ed
}

/** Types into the page editor as keystrokes: input rules ([[, #tag) react as they do to typing. */
export async function typeEditor(ed: Editor, text: string) {
  const v = ed.view
  for (const ch of text) {
    if (ctl.aborted) throw new Abort()
    if (ed.isDestroyed) return
    const { from, to } = v.state.selection
    const done = v.someProp('handleTextInput', (f) => f(v, from, to, ch, () => v.state.tr.insertText(ch, from, to)))
    if (!done) v.dispatch(v.state.tr.insertText(ch, from, to))
    await wait(charDelay())
  }
}

/** A key pressed in the editor (Enter, Tab), through the editor's own key handling. */
export async function keyEditor(ed: Editor, k: string, init: KeyboardEventInit = {}) {
  key(ed.view.dom, k, init)
  await wait(still() ? 50 : 250)
}

/** Puts the cursor in a new empty line at the end of the page. */
export function lineAtEnd(ed: Editor) {
  const end = ed.state.doc.content.size
  const last = ed.state.doc.lastChild
  if (last && last.type.name === 'paragraph' && last.content.size === 0) ed.chain().focus('end').run()
  else ed.chain().insertContentAt(end, { type: 'paragraph' }).focus('end').run()
}
