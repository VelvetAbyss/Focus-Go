import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { autoUpdate, flip, hide, offset, shift, size, useFloating } from '@floating-ui/react'
import type { DayNote, DayNoteTone } from './dayNotesStorage'
import './dayNotes.css'

export type DayNotePeekAnchor = {
  dateKey: string
  cell: HTMLElement
}

type DayNotePeekProps = {
  anchor: DayNotePeekAnchor
  heading: string
  notes: DayNote[]
  tone: DayNoteTone
  onDismiss: () => void
}

// The grid clips its children. Keep the paper touching the cell so the pointer
// can move straight onto a long list without crossing another date.
const DayNotePeek = ({ anchor, heading, notes, tone, onDismiss }: DayNotePeekProps) => {
  const list = useRef<HTMLUListElement>(null)
  const { refs, floatingStyles, isPositioned, middlewareData } = useFloating({
    elements: { reference: anchor.cell },
    strategy: 'fixed',
    placement: 'bottom-end',
    transform: false,
    whileElementsMounted: autoUpdate,
    middleware: [
      // A short slip can sit just under the printed date. A scrolling stack
      // stays outside the button so the day remains clickable.
      offset(({ rects, placement }) => placement.startsWith('bottom') && notes.length === 1 && rects.floating.height < 150
        ? Math.min(0, 34 - rects.reference.height) : 0),
      flip({ padding: 8 }),
      shift({ padding: 8 }),
      size({ padding: 8, apply({ elements, availableHeight }) {
        elements.floating.style.maxHeight = Math.max(0, availableHeight) + 'px'
        const node = list.current
        // Short previews must not intercept clicks on nearby dates.
        elements.floating.toggleAttribute('data-scrollable', !!node && node.scrollHeight > node.clientHeight)
      } }),
      hide(),
    ],
  })

  const hidden = middlewareData.hide?.referenceHidden
  useEffect(() => {
    if (hidden) {
      onDismiss()
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      if (event.key === 'Escape') {
        onDismiss()
        return
      }
      const node = list.current
      if (!node || node.scrollHeight <= node.clientHeight) return
      // The cell also contains interactive task chips with their own shortcuts.
      if (event.target !== anchor.cell.querySelector(':scope > .calendar-grid-day')) return
      const step = Math.max(1, node.clientHeight - 24)
      switch (event.key) {
        case 'PageDown': node.scrollTop += step; break
        case 'PageUp': node.scrollTop -= step; break
        case 'Home': node.scrollTop = 0; break
        case 'End': node.scrollTop = node.scrollHeight; break
        default: return
      }
      event.preventDefault()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [anchor.cell, hidden, onDismiss])

  if (typeof document === 'undefined' || !notes.length) return null
  return createPortal(
    <div
      ref={refs.setFloating}
      className="day-note-peek"
      role="tooltip"
      // A stationary pointer near (0, 0) must not enter and leave the
      // measuring element while a keyboard preview moves into place.
      style={{ ...floatingStyles, visibility: isPositioned ? 'visible' : 'hidden' }}
      onMouseDown={event => event.preventDefault()}
      data-note-tone={tone}
      onMouseLeave={event => {
        if (!(event.relatedTarget instanceof Node && anchor.cell.contains(event.relatedTarget))) onDismiss()
      }}
    >
      <p className="day-note-peek__head">
        <span className="day-note-fold" aria-hidden="true" />
        {heading}
        {notes.length > 1 ? <span className="day-note-peek__count">{notes.length}</span> : null}
      </p>
      <ul className="day-note-peek__list" ref={list} tabIndex={-1}>
        {notes.map((note) => (
          <li key={note.id} className="day-note-peek__item">
            {note.text}
          </li>
        ))}
      </ul>
    </div>,
    document.body,
  )
}

export default DayNotePeek
