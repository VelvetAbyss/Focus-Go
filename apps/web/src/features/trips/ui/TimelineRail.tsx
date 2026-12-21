import type { ReactNode } from 'react'
import { muted, subtleBorder, tx } from './tokens'

export const RAIL_HOUR_HEIGHT = 56
export const RAIL_START_HOUR = 6
export const RAIL_END_HOUR = 24

// eslint-disable-next-line react-refresh/only-export-components -- pure time<->Y helpers colocated with the rail component
export const minutesToY = (minutes: number) => ((minutes / 60) - RAIL_START_HOUR) * RAIL_HOUR_HEIGHT
// eslint-disable-next-line react-refresh/only-export-components -- pure time<->Y helpers colocated with the rail component
export const hhmmToMinutes = (hhmm: string): number | null => {
  const m = hhmm.match(/^([01]?\d|2[0-3]):([0-5]\d)$/)
  if (!m) return null
  return Number(m[1]) * 60 + Number(m[2])
}

type Slot = { start: number; end: number; block: ReactNode }

export const TimelineRail = ({ slots }: { slots: Slot[] }) => {
  if (slots.length === 0) return null
  // Keep real time proportional, but let dense groups grow instead of covering
  // adjacent activities or the add button at the bottom of the day.
  const groups: { start: number; end: number; blocks: ReactNode[] }[] = []
  for (const slot of [...slots].sort((a, b) => a.start - b.start)) {
    const end = Math.min(RAIL_END_HOUR * 60, Math.max(slot.start + 1, slot.end))
    const last = groups.at(-1)
    if (last && slot.start === last.start) {
      last.end = Math.max(last.end, end)
      last.blocks.push(slot.block)
    } else {
      // Different starts keep their own time ticks, even during a longer event.
      if (last) last.end = Math.min(last.end, slot.start)
      groups.push({ start: slot.start, end, blocks: [slot.block] })
    }
  }

  const firstHour = Math.min(RAIL_START_HOUR, Math.floor(groups[0].start / 60))
  const hours = Array.from({ length: RAIL_END_HOUR - firstHour + 1 }, (_, i) => firstHour + i)
  const points = [...new Set([...hours.map(h => h * 60), ...groups.flatMap(g => [g.start, g.end])])].sort((a, b) => a - b)
  const line = new Map(points.map((minute, index) => [minute, index + 1]))
  const rows = points.slice(1).map((minute, i) =>
    `minmax(${(minute - points[i]) * RAIL_HOUR_HEIGHT / 60}px, auto)`,
  )
  return (
    <div className="trip-time-rail" style={{ gridTemplateRows: rows.join(' ') }}>
      {hours.map(hour => (
        <span key={hour} aria-hidden="true" style={{
          ...tx(10, 500, muted), gridColumn: '1 / -1', gridRowStart: line.get(hour * 60),
          borderTop: `1px dashed ${subtleBorder}`, height: 0, pointerEvents: 'none',
        }}>
          {String(hour).padStart(2, '0')}:00
        </span>
      ))}
      {groups.map(group => (
        <div key={group.start} style={{ gridColumn: 2, gridRow: `${line.get(group.start)} / ${line.get(group.end)}` }}>
          {group.blocks}
        </div>
      ))}
    </div>
  )
}
