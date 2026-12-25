import { useRef, useState, type PointerEvent } from 'react'
import { useI18n } from '../../../../shared/i18n/useI18n'
import { useMotionPreference } from '../../../../shared/prefs/useMotionPreference'
import { FocusInk } from './FocusInk'
import './focusDial.css'

const clamp = (n: number) => Math.max(15, Math.min(120, Math.round(n / 5) * 5))
function angle(e: PointerEvent<SVGSVGElement>) {
  const bounds = e.currentTarget.getBoundingClientRect()
  const x = e.clientX - bounds.left - bounds.width / 2,
    y = e.clientY - bounds.top - bounds.height / 2
  if (Math.hypot(x, y) < bounds.width * 0.285) return
  return ((Math.atan2(x, -y) * 30) / Math.PI + 60) % 60
}
type Props = { value: number; title?: string; onChange: (n: number) => void; onClose: () => void }

export default function FocusDial({ value, title, onChange, onClose }: Props) {
  const { language, t } = useI18n()
  const { reduceMotion } = useMotionPreference()
  const zh = language === 'zh'
  const [preview, setPreview] = useState<number>()
  const [phase, setPhase] = useState<'enter' | 'ready' | 'return'>(title && !reduceMotion ? 'enter' : 'ready')
  const grip = useRef<{ id: number; angle: number; minutes: number } | undefined>(undefined)
  const minutes = preview ?? value
  const lap = minutes > 60 ? 60 : 0
  const clock = minutes + ':00'
  const label = t('focus.customDuration')
  const undoPreview = () => {
    grip.current = undefined
    setPreview(undefined)
  }
  const change = (n: number) => {
    setPhase('ready')
    if (n !== value) onChange(n)
  }
  const rotate = (e: PointerEvent<SVGSVGElement>) => {
    const drag = grip.current,
      a = angle(e)
    if (!drag || drag.id !== e.pointerId || a === undefined) return
    const delta = ((a - drag.angle + 90) % 60) - 30
    drag.angle = a
    drag.minutes = Math.max(15, Math.min(120, drag.minutes + delta))
    setPreview(clamp(drag.minutes))
  }
  return (
    <div className="fg-dial">
      <svg
        viewBox="0 0 240 240"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={15}
        aria-valuemax={120}
        aria-valuenow={minutes}
        aria-valuetext={minutes + ' ' + t('focus.minUnit')}
        onKeyDown={(e) => {
          const next = (
            {
              ArrowDown: minutes - 5,
              ArrowLeft: minutes - 5,
              ArrowUp: minutes + 5,
              ArrowRight: minutes + 5,
              Home: 15,
              End: 120,
              PageUp: minutes + 15,
              PageDown: minutes - 15,
            } as Record<string, number>
          )[e.key]
          if (typeof next !== 'number' || grip.current) return
          e.preventDefault()
          change(clamp(next))
        }}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0 || grip.current) return
          const a = angle(e)
          if (a === undefined) return
          e.currentTarget.setPointerCapture(e.pointerId)
          setPhase('ready')
          const n = lap + (a < 2.5 ? 60 : a)
          grip.current = { id: e.pointerId, angle: a, minutes: Math.max(15, n) }
          setPreview(clamp(n))
        }}
        onPointerMove={rotate}
        onPointerUp={(e) => {
          if (grip.current?.id !== e.pointerId) return
          rotate(e)
          const next = clamp(grip.current.minutes)
          undoPreview()
          change(next)
        }}
        onLostPointerCapture={undoPreview}
        onPointerCancel={undoPreview}
      >
        <circle cx="120" cy="120" r="117" className="fg-dial__bezel" />
        <circle cx="120" cy="120" r="81" stroke="var(--border)" fill="none" />
        <circle
          cx="120"
          cy="120"
          r="77"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="1.6"
          pathLength="60"
          strokeDasharray={minutes - lap + ' 60'}
          transform="rotate(-90 120 120)"
        />
        {Array.from({ length: 60 }, (_, i) => (
          <line
            key={i}
            x1={120}
            y1={9}
            x2={120}
            y2={i % 5 ? 14 : 19}
            stroke={i % 5 ? 'var(--ink-3)' : 'currentColor'}
            strokeWidth={i % 5 ? 0.7 : 1.6}
            transform={'rotate(' + i * 6 + ' 120 120)'}
          />
        ))}
        {Array.from({ length: 12 }, (_, i) => {
          const n = (i || 12) * 5 + lap
          return (
            <text
              key={i}
              x={120 + 91 * Math.sin((i * Math.PI) / 6)}
              y={124 - 91 * Math.cos((i * Math.PI) / 6)}
              textAnchor="middle"
              fill={n === minutes ? 'var(--accent)' : 'currentColor'}
            >
              {n < 15 ? '·' : n}
            </text>
          )
        })}
        <g transform={'rotate(' + minutes * 6 + ' 120 120)'} fill="var(--accent)">
          <path d="M120 5L123 19H117Z" />
          <circle cx="120" cy="43" r={preview !== undefined ? 5 : 3.6} />
        </g>
      </svg>
      <button
        type="button"
        className="fg-dial__center"
        aria-label={title ? (zh ? '返回专注任务' : 'Return to focus task') : zh ? '完成设置' : 'Done'}
        onClick={() => {
          if (title && !reduceMotion && phase !== 'return') setPhase('return')
          else onClose()
        }}
      >
        <span>{clock}</span>
        {phase !== 'ready' && title && (
          <FocusInk
            title={title}
            clock={clock}
            reverse={phase === 'return'}
            onFinish={() => (phase === 'return' ? onClose() : setPhase('ready'))}
          />
        )}
        <small>{title ?? (zh ? '完成' : 'Done')}</small>
      </button>
    </div>
  )
}
