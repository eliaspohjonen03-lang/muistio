// Runs the Rust core (crates/demo-wasm, compiled for WASI) inside the page,
// on an in-memory file system:
//   /data   the app's own data folder (settings, search index)
//   /vault  the notes folder, filled with the example pages on first start
// Both are saved to the browser's IndexedDB after changes, so the demo keeps
// its notes between visits. Opening the page with #reset starts over.

import { WASI, File, OpenFile, Directory, PreopenDirectory, ConsoleStdout, wasi as W } from '@bjorn3/browser_wasi_shim'
import wasmGzUrl from '../../target/demo/core.wasm.gz?url'

const DB = 'mind-bank-demo'
const STORE = 'fs'
const KEY = 'snapshot-v1'

// ---- files with modification times -------------------------------------
// The shim keeps no times and writes Filestat with a wrong layout; the core
// compares (mtime, size) to notice changes, so both are fixed here.

const nowNs = () => BigInt(Date.now()) * 1_000_000n

function statBytes(ino: bigint, type: number, size: bigint, mtim: bigint) {
  const s = new W.Filestat(ino, type, size)
  s.atim = s.mtim = s.ctim = mtim
  s.write_bytes = (view: DataView, ptr: number) => {
    view.setBigUint64(ptr, 0n, true)
    view.setBigUint64(ptr + 8, ino, true)
    view.setUint8(ptr + 16, type)
    view.setBigUint64(ptr + 24, 1n, true)
    view.setBigUint64(ptr + 32, size, true)
    view.setBigUint64(ptr + 40, mtim, true)
    view.setBigUint64(ptr + 48, mtim, true)
    view.setBigUint64(ptr + 56, mtim, true)
  }
  return s
}

class MFile extends File {
  mtim: bigint
  constructor(data: ArrayBuffer | Uint8Array, mtim?: bigint) {
    super(data)
    this.mtim = mtim ?? nowNs()
  }
  path_open(oflags: number, rights: bigint, fdflags: number) {
    const r = super.path_open(oflags, rights, fdflags)
    if (r.fd_obj) {
      if (oflags & W.OFLAGS_TRUNC) this.mtim = nowNs()
      return { ret: r.ret, fd_obj: new MOpenFile(this) }
    }
    return r
  }
  stat() {
    return statBytes(this.ino, W.FILETYPE_REGULAR_FILE, this.size, this.mtim)
  }
}

class MOpenFile extends OpenFile {
  declare file: MFile
  fd_write(data: Uint8Array) {
    this.file.mtim = nowNs()
    return super.fd_write(data)
  }
  fd_pwrite(data: Uint8Array, offset: bigint) {
    this.file.mtim = nowNs()
    return super.fd_pwrite(data, offset)
  }
  fd_filestat_set_size(size: bigint) {
    this.file.mtim = nowNs()
    return super.fd_filestat_set_size(size)
  }
}

// New files created by the core must be MFiles too.
const origCreate = (Directory.prototype as any).create_entry_for_path
;(Directory.prototype as any).create_entry_for_path = function (path: string, isDir: boolean) {
  const r = origCreate.call(this, path, isDir)
  if (r.entry && !isDir && !(r.entry instanceof MFile)) {
    const parts = path.split('/').filter((p) => p && p !== '.')
    // the entry was put in its parent folder under its last name
    let dir: Directory = this
    for (const p of parts.slice(0, -1)) dir = (dir.contents.get(p) as Directory) ?? dir
    const f = new MFile(new Uint8Array(0))
    dir.contents.set(parts[parts.length - 1], f)
    r.entry = f
  }
  return r
}

// ---- snapshot to IndexedDB ---------------------------------------------

type Snap = Record<string, { d: Uint8Array; t: number } | null> // null = folder

function snapshot(root: Directory, prefix: string, out: Snap) {
  for (const [name, e] of root.contents) {
    const p = prefix + '/' + name
    if (e instanceof Directory) {
      out[p] = null
      snapshot(e, p, out)
    } else if (e instanceof File) {
      out[p] = { d: (e as File).data, t: Number((e as MFile).mtim ?? 0n) / 1e6 }
    }
  }
}

function restore(snap: Snap, top: string): Map<string, any> {
  const root = new Directory(new Map())
  const keys = Object.keys(snap)
    .filter((k) => k.startsWith(top + '/'))
    .sort()
  for (const k of keys) {
    const parts = k.slice(top.length + 1).split('/')
    let dir = root
    for (const p of parts.slice(0, -1)) {
      let d = dir.contents.get(p) as Directory | undefined
      if (!d) {
        d = new Directory(new Map())
        ;(d as any).parent = dir
        dir.contents.set(p, d)
      }
      dir = d
    }
    const name = parts[parts.length - 1]
    const v = snap[k]
    if (v === null) {
      if (!dir.contents.has(name)) {
        const d = new Directory(new Map())
        ;(d as any).parent = dir
        dir.contents.set(name, d)
      }
    } else dir.contents.set(name, new MFile(v.d, BigInt(Math.round(v.t)) * 1_000_000n))
  }
  return root.contents
}

function idb(): Promise<IDBDatabase | null> {
  return new Promise((res) => {
    try {
      const r = indexedDB.open(DB, 1)
      r.onupgradeneeded = () => r.result.createObjectStore(STORE)
      r.onsuccess = () => res(r.result)
      r.onerror = () => res(null)
    } catch {
      res(null)
    }
  })
}

async function load(db: IDBDatabase | null): Promise<Snap | null> {
  if (!db) return null
  return new Promise((res) => {
    try {
      const r = db.transaction(STORE).objectStore(STORE).get(KEY)
      r.onsuccess = () => res((r.result as Snap) ?? null)
      r.onerror = () => res(null)
    } catch {
      res(null)
    }
  })
}

async function store(db: IDBDatabase | null, v: Snap | null) {
  if (!db) return
  await new Promise<void>((res) => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      if (v) tx.objectStore(STORE).put(v, KEY)
      else tx.objectStore(STORE).delete(KEY)
      tx.oncomplete = () => res()
      tx.onerror = () => res()
    } catch {
      res()
    }
  })
}

// ---- the module ---------------------------------------------------------

/** POSIX TZ for the browser's current offset, e.g. "<+0200>-02:00". */
function tz(): string {
  const off = -new Date().getTimezoneOffset()
  const s = off >= 0 ? '+' : '-'
  const a = Math.abs(off)
  const hh = String(Math.floor(a / 60)).padStart(2, '0')
  const mm = String(a % 60).padStart(2, '0')
  return `<${s}${hh}${mm}>${off >= 0 ? '-' : '+'}${hh}:${mm}`
}

const READ_ONLY = new Set([
  'app_info',
  'graph',
  'page_get',
  'search',
  'quick',
  'trash_list',
  'history_list',
  'history_get',
  'attachment_read',
  'layout_get',
  'markup_parse',
  'changes',
])

export interface DemoCore {
  call(cmd: string, args: Record<string, unknown>): { ok?: any; err?: string }
  asset(pageId: string, rel: string): { mime: string; data: Uint8Array } | null
}

export async function startCore(): Promise<DemoCore> {
  const reset = location.hash === '#reset'
  const db = await idb()
  if (reset) {
    await store(db, null)
    history.replaceState(null, '', location.pathname + location.search)
  }
  const snap = reset ? null : await load(db)

  const gz = await (await fetch(wasmGzUrl)).body!.pipeThrough(new DecompressionStream('gzip'))
  const module = await WebAssembly.compile(await new Response(gz).arrayBuffer())

  const dataDir = new PreopenDirectory('/data', snap ? restore(snap, '/data') : new Map())
  const vaultDir = new PreopenDirectory('/vault', snap ? restore(snap, '/vault') : new Map())
  const fds = [
    new OpenFile(new File([])),
    ConsoleStdout.lineBuffered((l) => console.log('[core]', l)),
    ConsoleStdout.lineBuffered((l) => console.warn('[core]', l)),
    dataDir,
    vaultDir,
  ]
  const wasi = new WASI([], [`TZ=${tz()}`], fds, { debug: false })
  const inst = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport })
  wasi.inst = inst as any
  const ex = inst.exports as any

  const enc = new TextEncoder()
  const dec = new TextDecoder()
  const put = (s: string): [number, number] => {
    const b = enc.encode(s)
    const p = ex.mb_alloc(b.length)
    new Uint8Array(ex.memory.buffer, p, b.length).set(b)
    return [p, b.length]
  }
  const out = () => new Uint8Array(ex.memory.buffer, ex.mb_out_ptr(), ex.mb_out_len()).slice()
  const panic = () => {
    const f = dataDir.dir.contents.get('panic.txt') as File | undefined
    return f ? dec.decode(f.data) : 'internal error'
  }

  // Like the app writing to disk, every change is stored at once: IndexedDB
  // copies the snapshot when the write is queued, so a reload or a closed
  // tab right after a change keeps it.
  const save = () => {
    const s: Snap = {}
    snapshot(dataDir.dir, '/data', s)
    snapshot(vaultDir.dir, '/vault', s)
    store(db, s)
  }

  ex.mb_init(snap ? 0 : 1)
  const init = JSON.parse(dec.decode(out()))
  if (init.err) throw new Error(init.err)
  if (!snap) save()

  return {
    call(cmd, args) {
      try {
        ex.mb_call(...put(cmd), ...put(JSON.stringify(args ?? {})))
      } catch (e) {
        // a panic aborts the module; nothing more can be done in this session
        return { err: panic() }
      }
      const r = JSON.parse(dec.decode(out()))
      if (!READ_ONLY.has(cmd)) save()
      return r
    },
    asset(pageId, rel) {
      const n = ex.mb_asset(...put(pageId), ...put(rel))
      if (!n) return null
      const b = out()
      return { mime: dec.decode(b.subarray(0, n)), data: b.subarray(n) }
    },
  }
}
