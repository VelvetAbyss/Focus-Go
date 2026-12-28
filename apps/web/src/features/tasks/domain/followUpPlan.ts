import { Temporal } from '@js-temporal/polyfill'
import type { WorldClockItem } from '../../../shared/prefs/preferences'
import { holidayFor, type Holiday } from '../../dashboard/worldClock/usHolidays'
import { DEFAULT_WORK_START, DEFAULT_WORK_END } from '../../dashboard/worldClock/workHours'
import { CHASE_INTERVAL_WORKDAYS } from './taskFollowUp'

type City = Pick<WorldClockItem, 'timeZone' | 'workStart' | 'workEnd'>
type LocalHours = { workEnd: number; workdays: number[]; overrides?: Record<string, 'work' | 'off'> }
const validMinute = (value: number) => Number.isInteger(value) && value >= 0 && value < 1440
const at = (day: Temporal.PlainDate, timeZone: string, minute: number) =>
  (minute === 1440 ? day.add({ days: 1 }) : day).toZonedDateTime({
    timeZone, plainTime: { hour: Math.floor(minute / 60) % 24, minute: minute % 60 },
  })

export const followUpPlan = (now: number, city: City, localZone: string, hours: LocalHours) => {
  const { timeZone, workStart = DEFAULT_WORK_START, workEnd = DEFAULT_WORK_END } = city
  if (!timeZone || !validMinute(workStart) || (!validMinute(workEnd) && workEnd !== 1440) || workStart >= workEnd) return null
  try {
    // Add calendar days in the recipient's zone, then resolve the offset on the target date.
    let day = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(timeZone).toPlainDate()
    const skipped: Holiday[] = []
    for (let left = CHASE_INTERVAL_WORKDAYS; left > 0;) {
      day = day.add({ days: 1 })
      if (day.dayOfWeek > 5) continue
      const holiday = holidayFor(timeZone, day.toString())
      if (holiday) skipped.push(holiday)
      else left--
    }
    const target = at(day, timeZone, workStart)
    const local = target.withTimeZone(localZone)
    const dueDate = local.toPlainDate().toString()
    let earlier: number | undefined
    for (let i = 0; i <= 7; i++) {
      const candidate = local.toPlainDate().subtract({ days: i })
      const close = at(candidate, localZone, hours.workEnd).epochMilliseconds
      if (close <= now) break
      const override = hours.overrides?.[candidate.toString()]
      const working = override ? override === 'work' : hours.workdays.includes(candidate.dayOfWeek % 7)
      if (working && close < target.epochMilliseconds) {
        earlier = close
        break
      }
    }
    return { dueDate, reminderAt: target.epochMilliseconds, earlier, skipped,
      remote: target.toPlainDateTime().toString({ smallestUnit: 'minute' }).replace('T', ' '),
      local: local.toPlainDateTime().toString({ smallestUnit: 'minute' }).replace('T', ' '),
    }
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) return null
    throw error
  }
}
