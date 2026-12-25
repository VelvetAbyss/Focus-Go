import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { ChevronUp, ChevronDown, Search, X } from 'lucide-react'
import { noteFindKey } from '../model/noteMatches'
import { useI18n } from '../../../shared/i18n/useI18n'
import { AppNumber } from '../../../shared/ui/AppNumber'
import './noteFind.css'

export default function NoteFindBar({
  editor,
  focusRequest,
  query,
  close,
}: {
  editor: Editor
  focusRequest?: { id: string; query: string }
  query: string
  close: () => void
}) {
  const { language } = useI18n()
  const zh = language === 'zh'
  // Refining inside the open note must never filter it out of the list.
  const [draft, setDraft] = useState(query)
  const [term, setTerm] = useState(query.trim())
  // Input and composition events may arrive in the same React batch.
  const composing = useRef(false)
  const [{ current, total, direction }, setCount] = useState({ current: 0, total: 0, direction: 0 })
  const frame = useRef(0)
  const queryInput = useRef<HTMLInputElement>(null)
  const reveal = useCallback(() => {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      if (editor.isDestroyed) return
      editor.view.dom.querySelector('.note-hit.is-current')?.scrollIntoView?.({ block: 'center', inline: 'nearest' })
    })
  }, [editor])

  useLayoutEffect(() => {
    composing.current = false
    setDraft(query)
    setTerm(query.trim())
    if (!focusRequest) return
    queryInput.current?.focus({ preventScroll: true })
    // The same result can be picked after the list hid the editor on mobile.
    reveal()
  }, [query, focusRequest, reveal])

  useLayoutEffect(() => {
    if (editor.isDestroyed) return
    const update = ({ transaction }: { transaction: Transaction }) => {
      const result = noteFindKey.getState(editor.state)
      const action = transaction.getMeta(noteFindKey)
      if (!result || (!action && !transaction.docChanged)) return
      const total = result.hits.length
      const current = total ? result.index + 1 : 0
      setCount(old => old.current === current && old.total === total
        ? old
        : { current, total, direction: action?.delta ?? 0 })
    }
    editor.on('transaction', update)
    return () => {
      editor.off('transaction', update)
      cancelAnimationFrame(frame.current)
      if (!editor.isDestroyed && noteFindKey.getState(editor.state)?.query) {
        editor.view.dispatch(editor.state.tr.setMeta(noteFindKey, { query: '' }).setMeta('addToHistory', false))
      }
    }
  }, [editor])

  useLayoutEffect(() => {
    if (editor.isDestroyed) return
    editor.view.dispatch(editor.state.tr.setMeta(noteFindKey, { query: term }).setMeta('addToHistory', false))
    reveal()
  }, [editor, term, reveal])

  function jump(delta: number) {
    if (editor.isDestroyed || !total) return
    editor.view.dispatch(editor.state.tr.setMeta(noteFindKey, { delta }).setMeta('addToHistory', false))
    reveal()
  }

  const label = zh ? '在正文中查找' : 'Find in note'
  const empty = zh ? '无匹配' : 'No matches'
  return (
    <div
      className="note-find-bar fg-reveal"
      role="group"
      aria-label={label}
      onKeyDown={e => {
        if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
        if (e.key === 'Escape') {
          e.stopPropagation()
          e.preventDefault()
          close()
        }
        if (e.key === 'Enter' && e.target === queryInput.current) {
          e.preventDefault()
          e.stopPropagation()
          jump(e.shiftKey ? -1 : 1)
        }
      }}
    >
      <label className="note-find-bar__field">
        <Search size={14} aria-hidden="true" />
        <input
          ref={queryInput}
          aria-label={label}
          placeholder={label}
          aria-keyshortcuts="Enter Shift+Enter Escape"
          value={draft}
          autoComplete="off"
          spellCheck={false}
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={e => {
            composing.current = false
            setDraft(e.currentTarget.value)
            setTerm(e.currentTarget.value.trim())
          }}
          onChange={e => {
            setDraft(e.target.value)
            if (!composing.current && !(e.nativeEvent as InputEvent).isComposing) setTerm(e.target.value.trim())
          }}
        />
        <span className="note-editor__sr-only" role="status" aria-atomic="true">
          {total ? `${current} / ${total}` : term ? empty : ''}
        </span>
        <span className="note-find-bar__count" aria-hidden="true">
          {total ? <><AppNumber value={current} trend={direction || undefined} animated={!!direction} /> / {total}</> : term ? empty : ''}
        </span>
      </label>
      <button type="button" disabled={!total} aria-label={zh ? '上一处' : 'Previous match'} onClick={() => jump(-1)}>
        <ChevronUp size={16} />
      </button>
      <button type="button" disabled={!total} aria-label={zh ? '下一处' : 'Next match'} onClick={() => jump(1)}>
        <ChevronDown size={16} />
      </button>
      <button type="button" aria-label={zh ? '退出正文查找' : 'Close find in note'} onClick={close}>
        <X size={15} />
      </button>
    </div>
  )
}
