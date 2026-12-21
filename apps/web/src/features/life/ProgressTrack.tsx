import { useCallback, useRef } from 'react'

const clampPct = (clientX: number, rect: DOMRect) =>
  Math.round(Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100)))

const clampValue = (value: number) => Math.max(0, Math.min(100, Math.round(value)))

type ProgressTrackProps = {
  value: number
  onChange: (pct: number) => void
  /** Preview a drag locally when committing it could remove the current row. */
  onPreview?: (pct: number | null) => void
  label?: string
  showLabel?: boolean
  color?: string
}

const ProgressTrack = ({ value, onChange, onPreview, label, showLabel = true, color = 'var(--text-primary)' }: ProgressTrackProps) => {
  const trackRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const safeValue = clampValue(value)

  const move = useCallback((clientX: number) => {
    const el = trackRef.current
    if (!el) return
    const next = clampPct(clientX, el.getBoundingClientRect())
    if (onPreview) onPreview(next)
    else onChange(next)
  }, [onChange, onPreview])

  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    if (!e.isPrimary || e.button !== 0) return
    e.preventDefault()
    dragging.current = true
    e.currentTarget.setPointerCapture(e.pointerId)
    move(e.clientX)
  }, [move])

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragging.current || !e.isPrimary) return
    move(e.clientX)
  }, [move])

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current || !event.isPrimary) return
    dragging.current = false
    if (!onPreview) return
    onPreview(null)
    if (event.type === 'pointerup') onChange(clampPct(event.clientX, event.currentTarget.getBoundingClientRect()))
  }

  const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 1
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault()
      onChange(clampValue(safeValue - step))
      return
    }
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault()
      onChange(clampValue(safeValue + step))
      return
    }
    if (event.key === 'Home') {
      event.preventDefault()
      onChange(0)
      return
    }
    if (event.key === 'End') {
      event.preventDefault()
      onChange(100)
    }
  }, [onChange, safeValue])

  return (
    <div className="life-field">
      {showLabel ? <span>{label ?? 'Progress'} — {safeValue}%</span> : null}
      <div
        ref={trackRef}
        className="life-progress-track"
        role="slider"
        tabIndex={0}
        aria-label={label ?? 'Progress'}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={safeValue}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onKeyDown={handleKeyDown}
      >
        <div className="life-progress-track__fill" style={{ width: `${safeValue}%`, background: color }} />
        <div className="life-progress-track__thumb" style={{ left: `${safeValue}%`, background: color }} />
      </div>
    </div>
  )
}

export default ProgressTrack
