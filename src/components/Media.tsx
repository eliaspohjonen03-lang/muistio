import { useState } from 'react'
import { useT } from '../i18n'
import { open as openModal } from '../state/modals'
import { AudioPlayer } from './AudioPlayer'
import { freshAssetUrl } from '../api'

/** An attachment shown on a page: image, drawing, audio, video or a plain file. */
export function Media({ pageId, path, kind, url, selected }: { pageId: string; path: string; kind: string; url: string; selected?: boolean }) {
  const t = useT()
  const [ver, setVer] = useState(0)
  const name = path.split('/').pop() ?? path
  const src = ver ? freshAssetUrl(url, ver) : url
  const editDrawing = async () => {
    const r = await openModal<{ path: string } | null>({ kind: 'drawing', pageId, path })
    if (r) setVer(Date.now())
  }
  return (
    <figure className={'blk ' + kind + (selected ? ' sel' : '')} contentEditable={false} data-media={kind}>
      {kind === 'image' && <img src={src} alt={name} loading="lazy" />}
      {kind === 'drawing' && <img src={src} alt={t('media.drawing')} loading="lazy" onDoubleClick={editDrawing} title={t('attach.drawingTitle')} />}
      {kind === 'audio' && <AudioPlayer src={src} label={name} />}
      {kind === 'video' && <video src={src} controls preload="metadata" />}
      <figcaption className="cap blk-sel">
        <span>{kind !== 'file' ? t('media.' + kind) : '📎'}</span>
        <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {name}
        </span>
        {kind === 'drawing' && (
          <button className="ib" onClick={editDrawing}>
            ✎
          </button>
        )}
      </figcaption>
    </figure>
  )
}
