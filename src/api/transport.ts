// The only way the UI reaches the core. In the app this is Tauri's IPC;
// in a plain browser (development and e2e tests) it is the devserver's HTTP
// bridge, which runs exactly the same Rust command dispatcher. In the
// single-file demo (src/demo) the same core runs in the page as WebAssembly.

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

interface DemoCore {
  call(cmd: string, args: Record<string, unknown>): { ok?: any; err?: string }
  asset(pageId: string, rel: string): { mime: string; data: Uint8Array } | null
}
const demo = (): DemoCore | undefined => (typeof window !== 'undefined' ? (window as any).__MB_DEMO__ : undefined)

function devBase(): string {
  const env = (import.meta as any).env?.VITE_API as string | undefined
  if (env) return env
  // When the devserver also serves the built UI, use the same origin.
  if (location.port === '1421' || location.port === '') return ''
  return 'http://127.0.0.1:1421'
}

export class ApiError extends Error {}

export async function call<T = any>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const d = demo()
  if (d) {
    const j = d.call(cmd, args)
    if ('err' in j) throw new ApiError(String(j.err))
    if (cmd === 'attachment_write' || cmd === 'attachment_add') dropAssetUrls(String(args.id))
    return j.ok as T
  }
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core')
    try {
      return (await invoke('call', { cmd, args })) as T
    } catch (e) {
      throw new ApiError(String(e))
    }
  }
  const r = await fetch(`${devBase()}/api/${cmd}`, { method: 'POST', body: JSON.stringify(args), headers: { 'content-type': 'application/json' } })
  const j = await r.json()
  if ('err' in j) throw new ApiError(j.err)
  return j.ok as T
}

type Listener = (ev: any) => void
const listeners = new Set<Listener>()
let started = false

function startEvents() {
  if (started) return
  started = true
  if (demo()) return // nothing else writes to the demo's vault
  if (isTauri) {
    import('@tauri-apps/api/event').then(({ listen }) => listen('core-event', (e) => listeners.forEach((l) => l(e.payload))))
    return
  }
  // devserver: broadcast long-poll; `since` is the last event number seen
  let since: number | null = null
  const loop = async () => {
    for (;;) {
      try {
        const r = await fetch(`${devBase()}/events${since === null ? '' : `?since=${since}`}`)
        const { seq, items } = (await r.json()) as { seq: number; items: any[] }
        since = seq
        items.forEach((it) => listeners.forEach((l) => l(it)))
      } catch {
        await new Promise((res) => setTimeout(res, 2000))
      }
    }
  }
  loop()
}

export function onCoreEvent(l: Listener): () => void {
  listeners.add(l)
  startEvents()
  return () => listeners.delete(l)
}

/** URL of an attachment of a page. `rel` is the path written in the page. */
export function assetUrl(pageId: string, rel: string): string {
  if (demo()) return demoAssetUrl(pageId, rel)
  const p = `${encodeURIComponent(pageId)}/${rel.split('/').map(encodeURIComponent).join('/')}`
  if (isTauri) {
    const ua = navigator.userAgent
    // Windows and Android serve custom schemes as http://<scheme>.localhost
    return /Windows|Android/i.test(ua) ? `http://mkasset.localhost/${p}` : `mkasset://localhost/${p}`
  }
  return `${devBase()}/asset/${p}`
}

/** `url` of an attachment that has changed since the page was drawn. */
export function freshAssetUrl(url: string, ver: number): string {
  const key = demoUrlKeys.get(url)
  if (key) {
    const [pageId, rel] = key
    return demoAssetUrl(pageId, rel)
  }
  return `${url}?v=${ver}`
}

// Demo: attachments are read from the in-page core into blob: URLs.
const demoUrls = new Map<string, string>()
const demoUrlKeys = new Map<string, [string, string]>()

function demoAssetUrl(pageId: string, rel: string): string {
  const k = pageId + '\n' + rel
  const have = demoUrls.get(k)
  if (have) return have
  const a = demo()!.asset(pageId, rel)
  const url = a ? URL.createObjectURL(new Blob([a.data as BlobPart], { type: a.mime })) : 'data:,'
  if (a) {
    demoUrls.set(k, url)
    demoUrlKeys.set(url, [pageId, rel])
  }
  return url
}

/** After an attachment of the page changes; old URLs stay valid for what is on screen. */
function dropAssetUrls(pageId: string) {
  for (const k of [...demoUrls.keys()]) if (k.startsWith(pageId + '\n')) demoUrls.delete(k)
}
