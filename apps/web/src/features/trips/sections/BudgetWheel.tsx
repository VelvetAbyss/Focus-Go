import { useLayoutEffect, useRef, useState } from 'react'
import type { BudgetBreakdown } from '../budgetInsights'
import { CHART_PALETTE } from '../ui/Charts'
import { useMotionPreference } from '../../../shared/prefs/useMotionPreference'
import './budgetWheel.css'

type Props = {
  breakdown: BudgetBreakdown
  amount: (v: number) => string
  divisor: number
  caption: string
  unit: string
  zh: boolean
}
const tau = 2 * Math.PI
const { sin, cos } = Math

// Each category is cut into equal lengths before the pieces fan out.
// Merge back into one ring between split modes to avoid days × travellers paths.
function useDistribution(parts: number) {
  const { reduceMotion } = useMotionPreference()
  const [frame, setFrame] = useState({ count: parts, spread: 1 })
  const current = useRef(frame)
  useLayoutEffect(() => {
    const previous = current.current
    const paint = (count: number, spread: number) => {
      current.current = { count, spread }
      setFrame(current.current)
    }
    if (reduceMotion) {
      paint(parts, 1)
      return
    }
    if (previous.count === parts && previous.spread === 1) return
    const start = performance.now()
    const collapse = previous.count === 1 ? 0 : previous.spread
    const expand = parts === 1 ? 0 : 1
    let handle = 0
    const ease = (x: number) => x * x * (3 - 2 * x)
    const draw = (now: number) => {
      const p = Math.max(0, (now - start) / (collapse && expand ? 345 : 510))
      if (p >= collapse + expand) {
        paint(parts, 1)
        return
      }
      if (p < collapse) paint(previous.count, collapse * (1 - ease(p / collapse)))
      else paint(parts, ease(p - collapse))
      handle = requestAnimationFrame(draw)
    }
    handle = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(handle)
  }, [parts, reduceMotion])
  return reduceMotion ? { count: parts, spread: 1 } : frame
}
export function BudgetWheel({ breakdown, amount, divisor, caption, unit, zh }: Props) {
  const slices = breakdown.slices.filter((s) => s.planned > 0)
  const [target, setTarget] = useState<string | null>(null)
  const selected = slices.find((s) => s.id === target)
  const toggle = (id: string) => setTarget((old) => (old === id ? null : id))
  // Very small slices become illegible. Keep one proportional ring and show the real divisor.
  const grouped = divisor > 12 || divisor * slices.length > 120 || !Number.isInteger(divisor)
  const { count, spread } = useDistribution(grouped ? 1 : divisor)
  const value = amount(selected?.planned ?? breakdown.planned)
  const arcs = []
  let base = 0
  for (const [i, s] of slices.entries()) {
    for (let part = 0; part < count; part++) {
      const flat = base + (part * s.share) / count
      const cut = (part + base) / count
      const first = flat + (cut - flat) * spread
      const angle = tau * (first + s.share / (count * 2)) - Math.PI / 2
      const center = (tau * (part + 0.5)) / count - Math.PI / 2
      const gap = Math.min((s.share / count) * 0.07, 0.0035 / count ** 0.5)
      const length = s.share / count - 2 * gap
      const shift = count > 1 ? spread * 9 : 0
      const lift = selected?.id === s.id ? 4 : 0
      const color = CHART_PALETTE[i % CHART_PALETTE.length]
      const muted = selected && selected.id !== s.id
      arcs.push(
        <circle
          key={s.id + '-' + part}
          data-category={s.id}
          data-share={part}
          cx="0"
          cy="0"
          r="79"
          pathLength="1"
          transform={`translate(${shift * cos(center) + lift * cos(angle)} ${shift * sin(center) + lift * sin(angle)}) rotate(${360 * (first + gap) - 90})`}
          stroke={color}
          strokeWidth="23"
          fill="none"
          strokeDasharray={length + ' ' + (1 - length)}
          opacity={(muted ? 0.25 : 1) * (part === 0 ? 1 : 1 - spread * 0.62)}
          onClick={() => toggle(s.id)}
        >
          <title>{s.label + ' · ' + amount(s.planned)}</title>
        </circle>,
      )
    }
    base += s.share
  }
  return (
    <div className="trip-wheel" data-divisor={divisor}>
      <div className="trip-wheel-plot">
        <svg viewBox="-108 -108 216 216" aria-hidden="true" data-parts={count}>
          {arcs}
        </svg>
        <div className="trip-wheel-value">
          <span title={selected?.label}>{selected?.label ?? caption}</span>
          <strong style={{ fontSize: value.length > 12 ? '13px' : value.length > 8 ? '16px' : '20px' }}>
            {value}
          </strong>
          <span>
            {unit}
            {divisor > 1 ? ' · ÷ ' + divisor : ''}
          </span>
        </div>
      </div>
      <div
        className="trip-wheel-legend"
        role="group"
        aria-label={zh ? '选择预算类别' : 'Select budget category'}
      >
        {slices.map((s, i) => (
          <button type="button" key={s.id} aria-pressed={selected?.id === s.id} onClick={() => toggle(s.id)}>
            <i style={{ background: CHART_PALETTE[i % CHART_PALETTE.length] }} />
            <span>
              {s.emoji} {s.label}
            </span>
            <small>{Math.round(s.share * 100)}%</small>
            <strong>{amount(s.planned)}</strong>
          </button>
        ))}
      </div>
    </div>
  )
}
