import { useEffect, useReducer } from 'react'
import { useT } from '../i18n'
import { useActive } from './registry'
import { setListType, fixNested, joinPrevList } from './extensions'

/** The fixed formatting row shown at the top of a pane while its page is edited. */
export function Toolbar({ paneKey }: { paneKey: number }) {
  const t = useT()
  const entry = useActive(paneKey)
  const [, force] = useReducer((x: number) => x + 1, 0)
  const ed = entry?.editor
  useEffect(() => {
    if (!ed) return
    ed.on('transaction', force)
    return () => {
      ed.off('transaction', force)
    }
  }, [ed])
  if (!entry || !ed) return null
  const a = entry.actions
  const c = () => ed.chain().focus()
  const inTable = ed.isActive('table')
  const ol = ed.isActive('orderedList')
  const lt = ol ? ed.getAttributes('orderedList').listType : null
  const B = ({ k, on, run, label, cls }: { k: string; on?: boolean; run: () => void; label?: string; cls?: string }) => (
    <button
      type="button"
      className={(on ? 'on ' : '') + (cls ?? '')}
      title={t(k)}
      // the visible text must be part of the name (e.g. "1. Numbers")
      aria-label={label && label !== t(k) ? `${label} ${t(k)}` : t(k)}
      aria-pressed={on === undefined ? undefined : on}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
    >
      {label ?? t(k)}
    </button>
  )
  const item = ed.isActive('taskItem') ? 'taskItem' : 'listItem'
  return (
    <div className="etb" role="toolbar" aria-label={t('toolbar.label')}>
      <B k="toolbar.link" run={() => a.pick('link')} label={'[[ ' + t('toolbar.link')} />
      <B k="toolbar.tag" run={() => a.tag()} label={'# ' + t('toolbar.tag')} />
      <span className="grp" role="group" aria-label={t('toolbar.list')}>
        <B k="toolbar.bullet" label="•" on={ed.isActive('bulletList')} run={() => setListType(ed, 'b')} />
        <B k="toolbar.numbers" label="1." on={ol && lt === 'n'} run={() => setListType(ed, 'n')} />
        <B k="toolbar.letters" label="a." on={ol && lt === 'a'} run={() => setListType(ed, 'a')} />
        <B k="toolbar.roman" label="i." on={ol && lt === 'r'} run={() => setListType(ed, 'r')} />
      </span>
      <span className="grp" role="group">
        <B k="toolbar.outdent" label="⇤" run={() => c().liftListItem(item).run()} />
        <B
          k="toolbar.indent"
          label="⇥"
          run={() => {
            if (c().sinkListItem(item).run() || (joinPrevList(ed, item) && c().sinkListItem(item).run())) fixNested(ed)
          }}
        />
      </span>
      <span className="grp" role="group" aria-label={t('toolbar.heading')}>
        <B k="toolbar.h1" label="H1" on={ed.isActive('heading', { level: 1 })} run={() => c().toggleHeading({ level: 1 }).run()} />
        <B k="toolbar.h2" label="H2" on={ed.isActive('heading', { level: 2 })} run={() => c().toggleHeading({ level: 2 }).run()} />
        <B k="toolbar.h3" label="H3" on={ed.isActive('heading', { level: 3 })} run={() => c().toggleHeading({ level: 3 }).run()} />
      </span>
      <span className="grp" role="group" aria-label={t('toolbar.label')}>
        <B k="toolbar.bold" label="B" on={ed.isActive('bold')} run={() => c().toggleBold().run()} cls="fb" />
        <B k="toolbar.italic" label="I" on={ed.isActive('italic')} run={() => c().toggleItalic().run()} cls="fi" />
        <B k="toolbar.strike" label="S" on={ed.isActive('strike')} run={() => c().toggleStrike().run()} cls="fs" />
        <B k="toolbar.highlight" label="H" on={ed.isActive('highlight')} run={() => c().toggleHighlight().run()} cls="fh" />
      </span>
      {inTable ? (
        <>
          <B k="toolbar.addRow" run={() => c().addRowAfter().run()} />
          <B k="toolbar.addCol" run={() => c().addColumnAfter().run()} />
          <B k="toolbar.delRow" run={() => c().deleteRow().run()} />
          <B k="toolbar.delCol" run={() => c().deleteColumn().run()} />
          <B k="toolbar.delTable" run={() => c().deleteTable().run()} />
        </>
      ) : (
        <B k="toolbar.table" run={() => c().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run()} />
      )}
      <B k="toolbar.task" on={ed.isActive('taskList')} run={() => c().toggleTaskList().run()} />
      <B k="toolbar.quote" on={ed.isActive('blockquote')} run={() => c().toggleBlockquote().run()} />
      <B
        k="toolbar.code"
        on={ed.isActive('code') || ed.isActive('codeBlock')}
        run={() => (ed.state.selection.empty || ed.isActive('codeBlock') ? c().toggleCodeBlock().run() : c().toggleCode().run())}
      />
      <span className="sepv" />
      <B k="toolbar.image" run={() => a.media('image')} />
      <B k="toolbar.drawing" run={() => a.media('drawing')} />
      <B k="toolbar.audio" run={() => a.media('audio')} />
      <B k="toolbar.video" run={() => a.media('video')} />
      <span className="sepv" />
      <B k="toolbar.subpage" run={() => a.subpage()} />
      <B k="toolbar.fromSelection" run={() => a.fromSelection()} />
      <B k="toolbar.done" run={() => a.done()} cls="done" />
    </div>
  )
}
