import { api, onCoreEvent, isTauri, type Graph } from '../api'
import { getState, setState, toast, newPane, type View, type Pane } from './store'
import { G } from './graph'
import { systemLang, translate } from '../i18n'
import { open as openModal } from './modals'

export const t = (k: string, v?: Record<string, string | number>) => translate(getState().lang, k, v)
export const graph = () => new G(getState().graph, getState().theme)

/** Listeners for pages changed on disk (open editors reload). */
const diskListeners = new Set<(ids: string[]) => void>()
export function onDiskChange(f: (ids: string[]) => void) {
  diskListeners.add(f)
  return () => diskListeners.delete(f)
}

export async function boot() {
  const info = await api.info()
  const s = info.settings
  const lang = s.lang ?? systemLang()
  let theme = s.theme
  if (!theme) {
    theme = 'dark'
    await api.setSettings({ theme })
  }
  applyTheme(theme)
  document.documentElement.lang = lang
  setState({ settings: { ...s, theme }, lang, theme, version: info.version })
  onCoreEvent((ev) => {
    if (ev?.type === 'vault-changed') {
      reloadGraph()
      const r = ev.report || {}
      const ids = [...(r.changed || []), ...(r.moved || [])]
      diskListeners.forEach((f) => f(ids))
    }
  })
  let vault = info.vault
  if (!vault && s.vault) {
    try {
      const r = await api.openLast()
      vault = r?.root ?? null
      if (r) openProblems(r.problems)
      else setState({ openError: translate(getState().lang, 'welcome.lastMissing', { path: s.vault }) })
    } catch (e) {
      vault = null
      setState({ openError: translate(getState().lang, 'welcome.lastFailed', { path: s.vault, msg: String(e) }) })
    }
  }
  if (vault) await afterOpen(vault)
  setState({ ready: true })
  if (isTauri) import('./updates').then((m) => m.autoCheck())
}

/** Files that could not be fixed when the folder was opened: the folder opened all the same; say which ones. */
export function openProblems(problems: string[] | undefined) {
  if (!problems?.length) return
  const lang = getState().lang
  const shown = problems.slice(0, 3).join('\n')
  toast(translate(lang, 'welcome.problems', { n: String(problems.length), list: shown + (problems.length > 3 ? '\n…' : '') }), undefined, 20000)
}

export function applyTheme(theme: 'light' | 'dark') {
  document.documentElement.dataset.theme = theme
}

export async function afterOpen(vault: string) {
  setState({ vault })
  await reloadGraph()
  const g = graph()
  const recent = (getState().settings?.recent ?? []).filter((r) => g.has(r))
  const first = recent[0] ?? g.top()[0]
  if (first && getState().panes.length === 0) setState({ panes: [newPane(first)] })
}

let reloading: Promise<void> | null = null
let again = false
export async function reloadGraph() {
  if (reloading) {
    again = true
    return reloading
  }
  reloading = (async () => {
    do {
      again = false
      const g: Graph = await api.graph()
      setState((s) => ({
        graph: g,
        graphVer: s.graphVer + 1,
        // drop panes whose page vanished
        panes: s.panes.filter((p) => g.pages[p.id]),
      }))
    } while (again)
  })()
  try {
    await reloading
  } finally {
    reloading = null
  }
}

export async function setSettings(patch: Record<string, any>) {
  await api.setSettings(patch)
  setState((s) => ({ settings: s.settings ? { ...s.settings, ...patch } : s.settings }))
  if (patch.theme) {
    applyTheme(patch.theme)
    setState({ theme: patch.theme })
  }
  if (patch.lang) {
    document.documentElement.lang = patch.lang
    setState({ lang: patch.lang })
  }
}

export function setView(v: View) {
  setState({ view: v })
}

function touch(id: string) {
  api.touch(id).catch(() => {})
  setState((s) => ({
    settings: s.settings ? { ...s.settings, recent: [id, ...s.settings.recent.filter((r) => r !== id)].slice(0, 30) } : s.settings,
  }))
}

/** Opens a page alone (replaces open pages). */
export function openOnly(id: string, focusTitle = false) {
  touch(id)
  setState({ panes: [newPane(id, null, { focusTitle })], view: 'pages' })
}

/**
 * Opens `id` from the page tree. On the desktop only the main (first) page changes and the pages
 * opened beside it stay; on a phone it is the only page, as with `openOnly`.
 */
export function openMain(id: string) {
  const s = getState()
  if (s.narrow || s.panes.length < 2) return openOnly(id)
  touch(id)
  if (s.panes[0].id === id) return setState({ view: 'pages' })
  // the page beside was opened from something on the old main page: no curve to the new one
  setState((x) => ({ panes: [newPane(id), ...x.panes.slice(1).map((p, i) => (i === 0 ? { ...p, from: null } : p))], view: 'pages' }))
}

/** Opens `id` next to pane `k`; panes right of `k` close. */
export function openFrom(k: number, id: string, fromKey: string | null, focusTitle = false) {
  touch(id)
  setState((s) => ({ panes: [...s.panes.slice(0, k + 1), newPane(id, fromKey, { focusTitle })], view: 'pages' }))
}

export function updatePane(key: number, patch: Partial<Pane> | ((p: Pane) => Partial<Pane>)) {
  setState((s) => ({ panes: s.panes.map((p) => (p.key === key ? { ...p, ...(typeof patch === 'function' ? patch(p) : patch) } : p)) }))
}

export function closePane(k: number) {
  setState((s) => {
    if (s.panes.length <= 1) return {}
    if (k === 0) {
      const rest = s.panes.slice(1)
      rest[0] = { ...rest[0], from: null }
      return { panes: rest }
    }
    return { panes: s.panes.slice(0, k) }
  })
}

export function back() {
  setState((s) => (s.panes.length > 1 ? { panes: s.panes.slice(0, -1) } : {}))
}

export function topPaneId(): string | null {
  const p = getState().panes
  return p.length ? p[p.length - 1].id : null
}

function errToast(e: unknown) {
  toast(t('common.error', { msg: String((e as any)?.message ?? e) }))
}

/** Creates a page; returns its id. */
export async function createPage(opts: { title: string; parent?: string | null; before?: string | null; embed?: boolean; body?: string }) {
  try {
    const { id } = await api.create(opts)
    await reloadGraph()
    setState({ freshId: id })
    return id
  } catch (e) {
    errToast(e)
    return null
  }
}

/** New subpage at the end of `parent` and opened beside the pane `k` (phone) or in place (desktop). */
export async function newSubpage(k: number, parent: string, before: string | null = null) {
  const id = await createPage({ title: t('common.newSubpage'), parent, before, embed: true })
  if (!id) return
  const panes = getState().panes
  const pk = panes.findIndex((p) => p.id === parent)
  // desktop: the new subpage opens in place on the same page, its name ready to type
  if (pk >= 0 && !getState().narrow) {
    updatePane(panes[pk].key, (p) => ({ open: [...p.open, `${parent}/${id}`] }))
    setState({ renameSub: id })
    return
  }
  if (pk >= 0) {
    updatePane(panes[pk].key, (p) => ({ open: [...p.open, `${parent}/${id}`] }))
    openFrom(pk, id, `sub:${parent}/${id}`, true)
  } else {
    setState({ panes: [newPane(parent, null, { open: [`${parent}/${id}`] }), newPane(id, `sub:${parent}/${id}`, { focusTitle: true })], view: 'pages' })
  }
  void k
}

/** Creates a page at a position in the tree: under `parent` before `before`. */
export async function newAt(parent: string | null, before: string | null) {
  const id = await createPage({ title: t('common.untitled'), parent, before, embed: true })
  if (!id) return
  if (parent) {
    const panes = getState().panes
    const pk = panes.findIndex((p) => p.id === parent)
    if (pk >= 0) {
      updatePane(panes[pk].key, (p) => ({ open: [...p.open, `${parent}/${id}`] }))
      openFrom(pk, id, `sub:${parent}/${id}`, true)
    } else {
      setState({ panes: [newPane(parent, null, { open: [`${parent}/${id}`] }), newPane(id, `sub:${parent}/${id}`, { focusTitle: true })], view: 'pages' })
    }
  } else openOnly(id, true)
}

export async function renamePage(id: string, title: string) {
  const tt = title.replace(/\s+/g, ' ').trim()
  if (!tt || tt === graph().title(id)) return
  try {
    await api.rename(id, tt)
    await reloadGraph()
  } catch (e) {
    errToast(e)
  }
}

/** Delete flow with the questions from the spec. `fromParent` = where the user acted. */
/** A page with no text (subpages and links count as text). */
export async function isEmptyPage(id: string): Promise<boolean> {
  try {
    return (await api.page(id)).body.trim() === ''
  } catch {
    return false
  }
}

export async function deletePage(id: string, fromParent: string | null = null) {
  const g = graph()
  const title = g.title(id)
  const parents = g.parents(id)
  if (parents.length > 1) {
    const v = await openModal<string | null>({
      kind: 'choice',
      title: t('del.title', { title }),
      text: t('del.multiParent'),
      options: [
        { value: 'here', label: t('del.onlyHere') },
        { value: 'all', label: t('del.everywhere'), danger: true },
      ],
    })
    if (!v) return
    if (v === 'here') {
      const from = fromParent && parents.includes(fromParent) ? fromParent : parents[parents.length - 1]
      try {
        await api.unembed(from, id)
        await reloadGraph()
        toast(t('del.removedHere'), {
          label: t('common.undo'),
          run: async () => {
            await api.attach(from, id)
            await reloadGraph()
          },
        })
      } catch (e) {
        errToast(e)
      }
      return
    }
  }
  let mode: 'withChildren' | 'detachChildren' = 'withChildren'
  const kids = g.kids(id)
  if (kids.length) {
    const v = await openModal<string | null>({
      kind: 'choice',
      title: t('del.title', { title }),
      text: t('del.hasChildren', { n: kids.length }),
      options: [
        { value: 'detachChildren', label: t('del.detachChildren') },
        { value: 'withChildren', label: t('del.withChildren'), danger: true },
      ],
    })
    if (!v) return
    mode = v as any
  } else if (parents.length <= 1 && !(await isEmptyPage(id))) {
    // an empty page goes without asking: the notice below can undo it
    const v = await openModal<string | null>({
      kind: 'choice',
      title: t('del.title', { title }),
      options: [{ value: 'yes', label: t('common.delete'), danger: true }],
    })
    if (!v) return
  }
  try {
    const { entry } = await api.remove(id, mode)
    await reloadGraph()
    toast(t('del.toast'), {
      label: t('common.undo'),
      run: async () => {
        await api.restore(entry)
        await reloadGraph()
      },
    })
  } catch (e) {
    errToast(e)
  }
}

export async function search(q: string) {
  setState({ query: q, view: 'search' })
}

/** Opens the "new page" dialog (Ctrl+N, floating +, map). */
export async function newPageDialog(origin: View) {
  const parent = origin === 'pages' ? topPaneId() : null
  await openModal({ kind: 'newPage', origin, parent })
}

/** Creates the page chosen in the new page dialog and shows it. */
export async function createFromDialog(name: string, parent: string | null, origin: View, before: string | null = null) {
  const id = await createPage({ title: name || t('common.untitled'), parent, before, embed: true })
  if (!id) return
  if (origin === 'map') {
    setState({ view: 'map', mapSelect: id })
  } else if (origin === 'tree') {
    setState({ view: 'tree', freshId: id })
  } else if (parent) {
    const panes = getState().panes
    const pk = panes.findIndex((p) => p.id === parent)
    if (pk >= 0) {
      updatePane(panes[pk].key, (p) => ({ open: [...p.open, `${parent}/${id}`] }))
      openFrom(pk, id, `sub:${parent}/${id}`)
    } else openOnly(id)
  } else openOnly(id)
}

/** Moves a page in the hierarchy (drag and drop). `from` = the parent it was dragged out of. */
export async function movePage(id: string, from: string | null, to: string | null, before: string | null) {
  if (to === id) return
  const { flushAll } = await import('../editor/registry')
  await flushAll()
  try {
    await api.move(id, from, to, before)
    await reloadGraph()
    toast(t('pages.moved'))
  } catch (e) {
    errToast(e)
  }
}

/**
 * Detaches a page from one parent. With no other parent it pops up to the top
 * level (its subpages go with it); otherwise it stays in its other branch and
 * only this hierarchy link goes.
 */
export async function detachPage(id: string, parent: string) {
  const { flushAll } = await import('../editor/registry')
  await flushAll()
  const g = graph()
  const others = g.parents(id).filter((p) => p !== parent)
  const kids = g.kids(parent)
  const i = kids.indexOf(id)
  const before = i >= 0 ? kids[i + 1] ?? null : null
  try {
    if (others.length) await api.unembed(parent, id)
    else await api.move(id, parent, null, null)
    await reloadGraph()
    toast(others.length ? t('pages.detachedLink', { name: g.title(parent) }) : t('pages.detachedTop', { name: g.title(id) }), {
      label: t('common.undo'),
      run: async () => {
        try {
          if (others.length) await api.attach(parent, id, before)
          else await api.move(id, null, parent, before)
          await reloadGraph()
        } catch (e) {
          errToast(e)
        }
      },
    })
  } catch (e) {
    errToast(e)
  }
}

/** Where a dragged page would land: the page under the pointer and the subpage to insert before. */
export function dropTargetAt(x: number, y: number): { to: string | null; before: string | null } | null {
  const el = document.elementFromPoint(x, y) as HTMLElement | null
  if (!el) return null
  const tree = el.closest<HTMLElement>('[data-tree]')
  if (tree) return { to: tree.dataset.tree!, before: null }
  const sub = el.closest<HTMLElement>('.sub[data-sub]')
  if (sub) {
    const host = sub.parentElement?.closest<HTMLElement>('.ed[data-page]')
    if (host) return { to: host.dataset.page!, before: sub.dataset.sub! }
  }
  const ed = el.closest<HTMLElement>('.ed[data-page]')
  if (ed) return { to: ed.dataset.page!, before: null }
  const pane = el.closest<HTMLElement>('.pane')
  const pid = pane?.querySelector<HTMLElement>('.ed[data-page]')?.dataset.page
  if (pid) return { to: pid, before: null }
  return null
}

/** Desktop: a new subpage at the end of the subpage shown at `path` in pane `paneKey`, opened in place. */
export async function newSubInPlace(paneKey: number, path: string, parent: string) {
  const id = await createPage({ title: t('common.newSubpage'), parent, embed: true })
  if (!id) return
  updatePane(paneKey, (p) => ({ open: [...new Set([...p.open, path, `${path}/${id}`])] }))
  setState({ renameSub: id })
}

/** Notes page: open (or close) every subpage shown in pane `paneKey`, at `path` and below ('' = the whole page). */
export function openAllSubs(paneKey: number, path: string, open: boolean) {
  const g = graph()
  const pane = getState().panes.find((p) => p.key === paneKey)
  if (!pane) return
  const root = path || pane.id
  const under = (x: string) => x === root || x.startsWith(root + '/')
  if (!open) {
    updatePane(paneKey, (p) => ({ open: p.open.filter((x) => (path ? !under(x) : false)) }))
    return
  }
  const out: string[] = []
  const walk = (p: string, id: string, depth: number) => {
    if (depth > 12 || out.length > 3000) return
    for (const k of g.kids(id)) {
      if (p.split('/').includes(k)) continue
      const kp = `${p}/${k}`
      out.push(kp)
      walk(kp, k, depth + 1)
    }
  }
  if (path) out.push(path)
  walk(root, root.split('/').pop()!, 0)
  updatePane(paneKey, (p) => ({ open: [...new Set([...p.open, ...out])] }))
}
