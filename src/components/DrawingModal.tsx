// Excalidraw in a modal. Drawings are stored as .excalidraw.svg: an image any
// program can show, with the editable scene embedded in the same file.
import { useEffect, useState } from 'react'
import '@excalidraw/excalidraw/index.css'
import { Excalidraw, exportToSvg, loadFromBlob } from '@excalidraw/excalidraw'
import { api, blobToBase64 } from '../api'
import { useT } from '../i18n'
import { useStore, toast } from '../state/store'
import { ModalShell } from './Modals'
import type { ModalSpec } from '../state/modals'

// fonts are served by the app itself (scripts/copy-assets.mjs), never from a CDN
;(window as any).EXCALIDRAW_ASSET_PATH = '/excalidraw-assets/'

type M = Extract<ModalSpec, { kind: 'drawing' }>

function b64ToBlob(b64: string, type: string) {
  const bin = atob(b64)
  const u = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i)
  return new Blob([u], { type })
}

export default function DrawingModal({ m }: { m: M }) {
  const t = useT()
  const theme = useStore((s) => s.theme)
  const lang = useStore((s) => s.lang)
  const [xapi, setXapi] = useState<any>(null)
  const [initial, setInitial] = useState<any>(undefined)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    if (!m.path) {
      setInitial(null)
      return
    }
    api
      .readAttachment(m.pageId, m.path)
      .then(({ data }) => loadFromBlob(b64ToBlob(data, 'image/svg+xml'), null, null))
      .then((scene) => live && setInitial({ elements: scene.elements, files: scene.files, appState: { viewBackgroundColor: scene.appState?.viewBackgroundColor ?? '#ffffff' } }))
      .catch((e) => {
        toast(t('common.error', { msg: String(e?.message ?? e) }))
        live && setInitial(null)
      })
    return () => {
      live = false
    }
  }, [m.pageId, m.path, t])

  const save = async () => {
    if (!xapi) return
    setBusy(true)
    try {
      const elements = xapi.getSceneElements()
      const files = xapi.getFiles()
      const svg = await exportToSvg({
        elements,
        files,
        appState: { ...xapi.getAppState(), exportEmbedScene: true, exportBackground: true, viewBackgroundColor: '#ffffff', exportWithDarkMode: false },
        exportPadding: 16,
      })
      const text = '<?xml version="1.0" encoding="UTF-8"?>\n' + svg.outerHTML
      const data = await blobToBase64(new Blob([text], { type: 'image/svg+xml' }))
      if (m.path) {
        await api.writeAttachment(m.pageId, m.path, data)
        m.resolve({ path: m.path })
      } else {
        const { path } = await api.addAttachment(m.pageId, `${t('media.drawing')}.excalidraw.svg`, data)
        m.resolve({ path })
      }
    } catch (e: any) {
      toast(t('common.error', { msg: String(e?.message ?? e) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ModalShell title={t('attach.drawingTitle')} onClose={() => m.resolve(null)} wide>
      <div style={{ flex: '1 1 auto', minHeight: 300, position: 'relative', borderRadius: 10, overflow: 'hidden', border: '1px solid var(--line)' }}>
        {initial === undefined ? (
          <div className="note-s" style={{ padding: 20 }}>
            {t('attach.loadingEditor')}
          </div>
        ) : (
          <Excalidraw
            excalidrawAPI={(a: any) => setXapi(a)}
            initialData={initial ?? { appState: { viewBackgroundColor: '#ffffff' } }}
            theme={theme}
            langCode={lang === 'fi' ? 'fi-FI' : 'en'}
            UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false } }}
          />
        )}
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
        <button className="btn ghost" onClick={() => m.resolve(null)}>
          {t('common.cancel')}
        </button>
        <button data-k="drawing.save" className="btn" onClick={save} disabled={busy || !xapi}>
          {m.path ? t('attach.saveDrawing') : t('attach.insert')}
        </button>
      </div>
    </ModalShell>
  )
}
