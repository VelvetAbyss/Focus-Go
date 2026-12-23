import { useEffect, useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { CSSProperties, ReactNode } from 'react'
import { typography } from '../theme/typography'
import { cn } from '../lib/utils'

type DialogProps = {
  open: boolean
  title?: string
  onClose: () => void
  children: ReactNode
  panelClassName?: string
  contentClassName?: string
  panelStyle?: CSSProperties
}

const DIALOG_EXIT_MS = 360

const Dialog = ({ open, title, onClose, children, panelClassName, contentClassName, panelStyle }: DialogProps) => {
  const [mounted, setMounted] = useState(false)
  const [visible, setVisible] = useState(false)
  const panelRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const reduced = document.documentElement.dataset.motion === 'reduce' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (open) {
      setMounted(true)
      if (reduced) {
        setVisible(true)
        return
      }
      let frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(() => setVisible(true))
      })
      return () => window.cancelAnimationFrame(frame)
    }
    setVisible(false)
    if (reduced) {
      setMounted(false)
      return
    }
    // A transition may be cancelled or never start. Reopening cancels this fallback.
    if (!panelRef.current) return
    const exit = window.setTimeout(() => setMounted(false), DIALOG_EXIT_MS)
    return () => window.clearTimeout(exit)
  }, [open])

  useEffect(() => {
    if (!open) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.key !== 'Escape') return
      const panels = document.querySelectorAll('[data-focusgo-dialog-open="true"]')
      if (panels[panels.length - 1] !== panelRef.current) return
      event.preventDefault()
      event.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, onClose])

  if (!mounted) return null

  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) {
      onClose()
    }
  }

  const handlePanelClick = (e: React.MouseEvent) => {
    e.stopPropagation()
  }

  const dialog = (
    <div inert={!open} className={`dialog ${visible ? 'dialog--visible' : ''}`}>
      <div 
        className="dialog__backdrop" 
        onClick={handleBackdropClick}
        role="presentation" 
      />
      <div 
        className={cn('dialog__panel', panelClassName)} 
        style={panelStyle}
        onClick={handlePanelClick}
        onTransitionEnd={event => {
          if (!open && event.currentTarget === event.target && event.propertyName === 'opacity') setMounted(false)
        }}
        role="dialog"
        aria-modal="true"
        ref={panelRef}
        data-focusgo-dialog-open={open ? 'true' : 'false'}
      >
        {title && (
          <header className="dialog__header">
            <h2 data-type-role="section" style={typography.section}>{title}</h2>
          </header>
        )}
        <div className={cn('dialog__content', contentClassName)}>{children}</div>
      </div>
    </div>
  )

  return createPortal(dialog, document.body)
}

export default Dialog
