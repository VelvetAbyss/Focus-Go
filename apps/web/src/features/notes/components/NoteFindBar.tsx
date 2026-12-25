import { useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { ChevronUp, ChevronDown, X } from 'lucide-react'
import { noteFindKey } from '../model/noteMatches'
import { useI18n } from '../../../shared/i18n/useI18n'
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
  const [count, setCount] = useState('')
  const frame = useRef(0)
  const queryInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focusRequest) queryInput.current?.focus({ preventScroll: true })
  }, [focusRequest])
  useEffect(() => {
    if (editor.isDestroyed) return
    function update() {
      const result = noteFindKey.getState(editor.state)
      setCount(result?.hits.length ? `${result.index + 1} / ${result.hits.length}` : '0 / 0')
    }
    editor.on('transaction', update)
    editor.view.dispatch(editor.state.tr.setMeta(noteFindKey, { query }).setMeta('addToHistory', false))
    update()
    frame.current = requestAnimationFrame(() => {
      if (!editor.isDestroyed)
        editor.view.dom.querySelector('.note-hit.is-current')?.scrollIntoView?.({ block: 'nearest' })
    })
    return () => {
      editor.off('transaction', update)
      cancelAnimationFrame(frame.current)
      if (!editor.isDestroyed && noteFindKey.getState(editor.state)?.query) {
        editor.view.dispatch(editor.state.tr.setMeta(noteFindKey, { query: '' }).setMeta('addToHistory', false))
      }
    }
  }, [editor, query])
  function jump(delta: number) {
    if (editor.isDestroyed) return
    editor.view.dispatch(editor.state.tr.setMeta(noteFindKey, { delta }).setMeta('addToHistory', false))
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      if (!editor.isDestroyed)
        editor.view.dom.querySelector('.note-hit.is-current')?.scrollIntoView?.({ block: 'center' })
    })
  }
  return (
    <div
      className="note-find-bar"
      role="group"
      aria-label={zh ? '在正文中查找' : 'Find in note'}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') {
          e.stopPropagation()
          e.preventDefault()
          close()
        }
        if (e.key === 'Enter' && e.target === e.currentTarget.querySelector('input')) {
          e.preventDefault()
          jump(e.shiftKey ? -1 : 1)
        }
      }}
    >
      <input
        ref={queryInput}
        readOnly
        aria-label={zh ? '搜索词，回车查找下一个' : 'Query, Enter finds next'}
        value={query}
      />
      <span aria-live="polite">{count === '0 / 0' ? (zh ? '正文无匹配' : 'No body hits') : count}</span>
      <button
        type="button"
        disabled={count === '0 / 0'}
        aria-label={zh ? '上一处' : 'Previous match'}
        onClick={() => jump(-1)}
      >
        <ChevronUp size={16} />
      </button>
      <button
        type="button"
        disabled={count === '0 / 0'}
        aria-label={zh ? '下一处' : 'Next match'}
        onClick={() => jump(1)}
      >
        <ChevronDown size={16} />
      </button>
      <button type="button" aria-label={zh ? '退出正文查找' : 'Close find in note'} onClick={close}>
        <X size={15} />
      </button>
    </div>
  )
}
