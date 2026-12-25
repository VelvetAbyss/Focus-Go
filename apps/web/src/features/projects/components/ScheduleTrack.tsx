import type { CSSProperties } from 'react'
import { daysBetweenKeys } from '../../tasks/domain/taskRecurrence'
import type { ScheduleLine, scheduleScale } from '../domain/projectReschedule'
import { plannedFinish } from '../domain/projectInsights'

type Scale = NonNullable<ReturnType<typeof scheduleScale>>

export function ScheduleTrack({ line, scale, index }: { line: ScheduleLine; scale: Scale; index: number }) {
  const last = plannedFinish(line.task)
  if (!last) return null
  const first = line.task.startDate ?? last
  if (first > last) return null
  const shifted = line.edit ? line.offset : 0
  const percent = (n: number) => (n * 100) / scale.days + '%'
  const left = daysBetweenKeys(scale.start, first)
  const bar = { left: percent(left + 0.15), width: percent(daysBetweenKeys(first, last) + 0.7) }
  const gap = (line.slackUsed ?? 0) + (line.slackLeft ?? 0)
  const variables = {
    '--delay': Math.min(index, 5) * 62 + 'ms',
    '--travel': percent(-shifted),
    '--rest': gap ? (line.slackLeft ?? 0) / gap : 1,
    '--cell': percent(1),
  } as CSSProperties
  return (
    <div
      aria-hidden="true"
      className="pd-shift-track"
      style={variables}
      key={[scale.start, scale.end, shifted, gap, line.slackLeft].join(':')}
    >
      {shifted > 0 && <span className="pd-shift-origin" style={bar} />}
      <div className="pd-shift-layer">
        {gap > 0 && (
          <span
            className="pd-shift-fold"
            style={{ left: percent(left + shifted - gap + 0.15), width: percent(gap) }}
          />
        )}
        <span className="pd-shift-bar" style={{ ...bar, left: percent(left + shifted + 0.15) }} />
      </div>
    </div>
  )
}
