import { call, isTauri } from './transport'
export { onCoreEvent, assetUrl, isTauri, ApiError } from './transport'

export interface GPage {
  title: string
  color: string | null
  children: [string, boolean][]
  parents: string[]
  primary: string | null
  links: string[]
  /** how many links in the text point to each page in `links` (same order) */
  linkN?: number[]
  missing: string[]
  tags: string[]
  media: string[]
  created: string
  modified: string
  broken: boolean
}
export interface Graph {
  top: string[]
  pages: Record<string, GPage>
}
export interface Settings {
  vault: string | null
  theme: 'light' | 'dark' | null
  lang: 'fi' | 'en' | null
  historyDays: number
  trashDays: number
  recent: string[]
  device: string
  lastUpdateCheck: number
  mapLines?: { h: boolean; s: boolean; l: boolean } | null
  mapMode?: string | null
}
export interface AppInfo {
  version: string
  settings: Settings
  vault: string | null
}
export interface PageData {
  id: string
  title: string
  body: string
  hash: string
  broken: string | null
  created: string
  modified: string
  color: string | null
  file: string
  folder: string
  attachments: string[]
}
export interface SaveResult {
  hash: string
  detached: string[]
  conflict: string | null
}
export interface Reason {
  kind: string
  value: string
  n?: number
}
export interface Hit {
  id: string
  title: string
  path: string[]
  reasons: Reason[]
  snippet: string | null
  modified: string
}
export interface Results {
  total: number
  hits: Hit[]
  ms: number
}
export interface QuickHit {
  id: string
  title: string
  path: string[]
}
export interface TrashItem {
  entry: string
  id: string
  title: string
  pages: string[]
  deletedAt: string
  top_level: boolean
}
export interface Version {
  version: string
  time: string
  size: number
}

export const api = {
  info: () => call<AppInfo>('app_info'),
  setSettings: (patch: Partial<Settings>) => call<boolean>('settings_set', { patch }),
  openVault: (path: string) => call<{ pages: number; root: string; problems?: string[] }>('vault_open', { path }),
  openLast: () => call<{ pages: number; root: string; problems?: string[] } | null>('vault_open_last'),
  createExample: (path: string) => call('vault_create_example', { path }),
  /** The tour's own folder with a few pages; the user's folder stays the remembered one. */
  tourStart: () => call<{ pages: number; root: string }>('tour_start'),
  /** Back to the user's folder (null if there is none); the tour's folder is removed. */
  tourEnd: () => call<{ pages: number; root: string } | null>('tour_end'),
  graph: () => call<Graph>('graph'),
  page: (id: string) => call<PageData>('page_get', { id }),
  save: (id: string, body: string, baseHash: string, baseBody?: string) =>
    call<SaveResult>('page_save', { id, body, baseHash, baseBody }),
  forceSave: (id: string, body: string) => call<SaveResult>('page_force_save', { id, body }),
  create: (a: { title: string; parent?: string | null; before?: string | null; embed?: boolean; body?: string }) =>
    call<{ id: string }>('page_create', a as any),
  rename: (id: string, title: string) => call('page_rename', { id, title }),
  color: (id: string, color: string | null) => call('page_color', { id, color }),
  attach: (parent: string, child: string, before?: string | null) => call('page_attach', { parent, child, before }),
  unembed: (parent: string, child: string) => call('page_unembed', { parent, child }),
  move: (id: string, from: string | null, to: string | null, before: string | null) => call('page_move', { id, from, to, before }),
  remove: (id: string, mode: 'withChildren' | 'detachChildren') => call<{ entry: string }>('page_delete', { id, mode }),
  trash: () => call<TrashItem[]>('trash_list'),
  restore: (entry: string) => call<{ id: string }>('trash_restore', { entry }),
  purge: (entry: string) => call('trash_purge', { entry }),
  emptyTrash: () => call('trash_empty'),
  history: (id: string) => call<Version[]>('history_list', { id }),
  historyGet: (id: string, version: string) => call<{ title: string | null; body: string }>('history_get', { id, version }),
  historyRestore: (id: string, version: string) => call('history_restore', { id, version }),
  search: (q: string, limit = 100) => call<Results>('search', { q, limit }),
  quick: (q: string) => call<QuickHit[]>('quick', { q }),
  touch: (id: string) => call('recent_touch', { id }),
  addAttachment: (id: string, name: string, data: string) => call<{ path: string }>('attachment_add', { id, name, data }),
  writeAttachment: (id: string, path: string, data: string) => call('attachment_write', { id, path, data }),
  readAttachment: (id: string, path: string) => call<{ data: string }>('attachment_read', { id, path }),
  layout: () => call<{ version: number; positions: Record<string, [number, number]> }>('layout_get'),
  saveLayout: (positions: Record<string, [number, number]>) => call('layout_save', { positions }),
  rebuildIndex: () => call('index_rebuild'),
}

export async function reveal(id: string) {
  if (!isTauri) return false
  const { invoke } = await import('@tauri-apps/api/core')
  await invoke('reveal', { id })
  return true
}

export async function blobToBase64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer())
  let s = ''
  const CH = 0x8000
  for (let i = 0; i < buf.length; i += CH) s += String.fromCharCode(...buf.subarray(i, i + CH))
  return btoa(s)
}
