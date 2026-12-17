// What the tour shows, step by step, on the real app in a folder of its own.
import { api } from '../api'
import { getState, setState, newPane, type Desk } from '../state/store'
import { afterOpen, reloadGraph, t } from '../state/actions'
import { setDesk } from '../state/desk'
import { flushAll } from '../editor/registry'
import { Abort, click, ctl, drag, editorIn, hidePointer, key, keyEditor, lineAtEnd, moveTo, q, rightClick, setTour, tourState, typeEditor, typeField, wait } from './engine'

const c = (k: string) => t('tour.c.' + k)
const idOf = (title: string) => Object.entries(getState().graph.pages).find(([, p]) => p.title === title)?.[0] ?? null
/** The id of a page once it exists. */
async function page(title: string) {
  for (let i = 0; i < 125; i++) {
    const id = idOf(title)
    if (id) return id
    await wait(40)
  }
  throw new Error('tour: no page ' + title)
}
const pane = (k: number) => `.dws [data-pane="${k}"]`
const tool = (k: number, name: string) => `${pane(k)} .etb [data-k="toolbar.${name}"]`

/** Names a just-made subpage in place. `then`: Enter (on to its text) or leave the name field. */
async function nameSub(text: string, then: 'enter' | 'leave') {
  const el = await q('.subt-ed')
  await typeField(el, text)
  await wait(300)
  if (then === 'enter') key(el, 'Enter')
  else el.blur()
  await page(text)
  await wait(400)
}

async function mainEditor() {
  return editorIn(await q(`${pane(0)} .ed .tiptap`))
}

/** The map's own button that fits every page in view. */
async function fitMap() {
  await wait(500)
  await click('.dmap [data-k="map.center"]')
}

const STEPS: { k: string; run: () => Promise<void> }[] = [
  {
    k: 'write',
    run: async () => {
      await wait(1200)
      lineAtEnd(await mainEditor())
      await click(tool(0, 'subpage'))
      await nameSub(c('reno'), 'enter')
      const reno = await page(c('reno'))
      const body = await q(`${pane(0)} [data-sub="${reno}"] .subb .tiptap`)
      await typeEditor(editorIn(body), c('renoText'))
      await wait(600)
      await fitMap()
      await wait(1800)
    },
  },
  {
    k: 'tree',
    run: async () => {
      const reno = await page(c('reno'))
      await click(`.dtree [data-tree="${reno}"]`)
      await wait(800)
      for (const name of [c('electric'), c('roof')]) {
        lineAtEnd(await mainEditor())
        await click(tool(0, 'subpage'))
        await nameSub(name, 'leave')
      }
      await fitMap()
      await moveTo(await q(`.dtree [data-tree="${await page(c('roof'))}"]`))
      await wait(1600)
    },
  },
  {
    k: 'order',
    run: async () => {
      const reno = await page(c('reno'))
      const el = await page(c('electric'))
      const roof = await page(c('roof'))
      const sauna = await page(c('sauna'))
      // the roof first: dropped in the gap above the electricity row
      await drag(`.dtree [data-tree="${roof}"]`, () => document.querySelector<HTMLElement>(`.dtree .sz[data-gb="${el}"]`)!)
      await wait(1400)
      // the sauna page moves under the renovation
      await drag(`.dtree [data-tree="${sauna}"]`, () => document.querySelector<HTMLElement>(`.dtree [data-tree="${reno}"]`)!)
      await wait(800)
      await fitMap()
      await wait(1800)
    },
  },
  {
    k: 'link',
    run: async () => {
      const ed = await mainEditor()
      lineAtEnd(ed)
      await moveTo(ed.view.dom, 0.3, 0.9)
      await typeEditor(ed, c('funding') + ' [[')
      const inp = await q<HTMLInputElement>('.modal input')
      await wait(500)
      await typeField(inp, c('budgetQuery'))
      await q('.modal [role=option]')
      await wait(700)
      key(inp, 'Enter')
      await wait(900)
      await typeEditor(ed, ' #' + c('tag') + ' ')
      await wait(600)
      await moveTo(await q(`.dmap`), 0.6, 0.6)
      await wait(2000)
    },
  },
  {
    k: 'beside',
    run: async () => {
      const el = await page(c('electric'))
      await rightClick(`.dtree [data-tree="${el}"]`)
      await click('.ctxmenu [data-k="openBeside"]')
      await q(pane(1))
      await wait(2200)
    },
  },
  {
    k: 'media',
    run: async () => {
      const ed = editorIn(await q(`${pane(1)} .ed .tiptap`))
      lineAtEnd(ed)
      await typeEditor(ed, c('electricText'))
      await wait(400)
      await click(tool(1, 'insert'))
      await moveTo(await q('.ctxmenu.etm [data-k="toolbar.image"]'))
      await wait(500)
      await click('.ctxmenu.etm [data-k="toolbar.drawing"]')
      await draw()
      await wait(1800)
    },
  },
  {
    k: 'lists',
    run: async () => {
      const ed = editorIn(await q(`${pane(1)} .ed .tiptap`))
      lineAtEnd(ed)
      await click(tool(1, 'bullet'))
      await typeEditor(ed, c('item1'))
      await keyEditor(ed, 'Enter')
      await typeEditor(ed, c('item2'))
      await keyEditor(ed, 'Enter')
      await keyEditor(ed, 'Tab')
      await typeEditor(ed, c('item3'))
      await wait(1800)
    },
  },
  {
    k: 'files',
    run: async () => {
      await flushAll()
      await click(`${pane(1)} .phead button[aria-expanded]`)
      const path = await q(`${pane(1)} .path`)
      path.scrollIntoView({ block: 'center' })
      await wait(400)
      await moveTo(path, 0.3, 0.5)
      await wait(4500)
    },
  },
]
export const STEP_KEYS = STEPS.map((s) => s.k)

/** A few strokes in the real drawing editor, then saved like any drawing. */
async function draw() {
  const canvas = await q<HTMLElement>('.excalidraw canvas.interactive', 15000)
  await wait(600)
  const r = () => canvas.getBoundingClientRect()
  const pt = (x: number, y: number) => ({ x: r().left + r().width * x, y: r().top + r().height * y })
  const tools = async (name: string) => click(`.excalidraw [data-testid="toolbar-${name}"]`)
  await tools('rectangle')
  await dragPts(canvas, [pt(0.3, 0.35), pt(0.42, 0.6)])
  for (const y of [0.38, 0.475, 0.57]) {
    await tools('arrow')
    await dragPts(canvas, [pt(0.46, y), pt(0.64, y)])
  }
  await wait(600)
  await click('.modal [data-k="drawing.save"]')
  await q(`${pane(1)} .ed img, ${pane(1)} .ed .att`, 8000).catch(() => null)
}

/** Presses at the first point, moves through the others and lets go: what a mouse stroke is. */
async function dragPts(el: HTMLElement, pts: { x: number; y: number }[]) {
  const [a, ...rest] = pts
  await moveTo(a)
  const ev = (type: string, p: { x: number; y: number }, buttons = 1) =>
    new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: p.x, clientY: p.y, button: 0, buttons, pointerId: 1, pointerType: 'mouse', isPrimary: true })
  el.dispatchEvent(ev('pointerdown', a))
  let prev = a
  for (const b of rest)
    for (let i = 1; i <= 12; i++) {
      const p = { x: prev.x + ((b.x - prev.x) * i) / 12, y: prev.y + ((b.y - prev.y) * i) / 12 }
      setTour({ cursor: { ...tourState().cursor, ...p } })
      el.dispatchEvent(ev('pointermove', p))
      window.dispatchEvent(ev('pointermove', p))
      await wait(25)
      prev = p
    }
  el.dispatchEvent(ev('pointerup', prev, 0))
  window.dispatchEvent(ev('pointerup', prev, 0))
  await wait(300)
}

let saved: { desk: Desk } | null = null
let running = false

/** Runs the tour: in its own folder, then back to the user's folder. */
export async function runTour() {
  if (running) return
  running = true
  ctl.aborted = false
  ctl.ff = false
  saved = { desk: getState().desk }
  setTour({ on: true, done: false, paused: false, step: 0, total: STEPS.length, title: t('tour.start'), body: '' })
  try {
    await flushAll()
    const r = await api.tourStart()
    setState({ panes: [], view: 'pages', renameSub: null, mapSelect: null, query: '' })
    setDesk({ notes: true, map: true, full: null, treeHidden: false, search: false, scope: null, split: 0.5, hier: true, net: true })
    // the starting pages, in the user's language
    const projects = (await api.create({ title: c('projects'), parent: null, embed: false, body: c('projectsText') + '\n' })).id
    const fin = (await api.create({ title: c('finance'), parent: null, embed: false, body: c('financeText') + '\n' })).id
    await api.create({ title: c('budget'), parent: fin, embed: true, body: c('budgetText') + '\n' })
    await api.create({ title: c('sauna'), parent: null, embed: false, body: c('saunaText') + '\n' })
    await reloadGraph()
    await afterOpen(r.root)
    setState({ panes: [newPane(projects)] })
    for (let i = 0; i < STEPS.length; i++) {
      const s = STEPS[i]
      setTour({ step: i, title: t(`tour.${s.k}.title`), body: t(`tour.${s.k}.body`) })
      ctl.ff = false
      try {
        await s.run()
      } catch (e) {
        if (e instanceof Abort) throw e
        console.warn('tour step ' + s.k + ': ' + String((e as Error)?.message ?? e))
      }
      ctl.ff = false
      hidePointer()
      await wait(700)
    }
    hidePointer()
    setTour({ done: true, step: STEPS.length, title: t('tour.done.title'), body: t('tour.done.body') })
  } catch (e) {
    if (!(e instanceof Abort)) console.warn(e)
    await endTour()
  }
}

/** Back to the user's notes. */
export async function endTour() {
  ctl.aborted = true
  hidePointer()
  try {
    await flushAll()
  } catch {
    /* the tour's folder goes anyway */
  }
  setState({ panes: [], renameSub: null, mapSelect: null })
  const r = await api.tourEnd().catch(() => null)
  if (saved) setDesk({ ...saved.desk, search: false })
  saved = null
  if (r) await afterOpen(r.root)
  else setState({ vault: null, graph: { top: [], pages: {} } })
  setTour({ on: false, done: false })
  running = false
}
