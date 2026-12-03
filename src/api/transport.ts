// The only way the UI reaches the core. In the app this is Tauri's IPC;
// in a plain browser (development and e2e tests) it is the devserver's HTTP
// bridge, which runs exactly the same Rust command dispatcher.

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

function devBase(): string {
  const env = (import.meta as any).env?.VITE_API as string | undefined
  if (env) return env
  // When the devserver also serves the built UI, use the same origin.
  if (location.port === '1421' || location.port === '') return ''
  return 'http://127.0.0.1:1421'
}

export class ApiError extends Error {}

export async function call<T = any>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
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
  const p = `${encodeURIComponent(pageId)}/${rel.split('/').map(encodeURIComponent).join('/')}`
  if (isTauri) {
    const ua = navigator.userAgent
    // Windows and Android serve custom schemes as http://<scheme>.localhost
    return /Windows|Android/i.test(ua) ? `http://mkasset.localhost/${p}` : `mkasset://localhost/${p}`
  }
  return `${devBase()}/asset/${p}`
}
