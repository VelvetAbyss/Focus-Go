import { useMonthTransition } from '../../../shared/motion/useMonthTransition'
import { useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { todayDateKey } from '../model/dateKey'
import { usePreferences } from '../../../shared/prefs/usePreferences'

type HabitCalendarProps = {
  pending?: string | null
  completedDates: string[]
  onToggleCompletion: (dateKey: string) => Promise<void>
}

// Weekday headers and the month caption come from Intl rather than a hand-kept
// table: it stays correct for every locale the app adds later, and it formats
// the year the way each locale expects (2026年3月 vs March 2026).
const localeOf = (language: string) => (language === 'zh' ? 'zh-CN' : 'en-US')

const weekDayLabels = (language: string) => {
  const fmt = new Intl.DateTimeFormat(localeOf(language), { weekday: 'narrow' })
  // 2024-01-07 is a Sunday, matching this grid's Sunday-first column order.
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2024, 0, 7 + i)))
}

const monthCaption = (language: string, year: number, month: number) =>
  new Intl.DateTimeFormat(localeOf(language), { year: 'numeric', month: 'long' })
    .format(new Date(year, month, 1))

const toDateKey = (year: number, month: number, day: number) => {
  const monthText = `${month + 1}`.padStart(2, '0')
  const dayText = `${day}`.padStart(2, '0')
  return `${year}-${monthText}-${dayText}`
}

export const HabitCalendar = ({ completedDates, pending, onToggleCompletion }: HabitCalendarProps) => {
  const { language } = usePreferences()
  const [currentMonth, setCurrentMonth] = useState(() => new Date())
  const weekDays = useMemo(() => weekDayLabels(language), [language])

  const root = useRef<HTMLDivElement>(null)
  useMonthTransition(root, currentMonth)
  const year = currentMonth.getFullYear()
  const month = currentMonth.getMonth()
  const doneDays = useMemo(() => new Set(completedDates), [completedDates])
  const firstDay = new Date(year, month, 1)
  const lastDay = new Date(year, month + 1, 0)
  const daysInMonth = lastDay.getDate()
  const startingDayOfWeek = firstDay.getDay()
  const today = todayDateKey()


  return (
    <div ref={root} className="habit-calendar">
      <div className="habit-calendar__nav">
        <button
          type="button"
          className="habit-calendar__nav-button"
          aria-label={language === 'zh' ? '上个月' : 'Previous month'}
          onClick={() => setCurrentMonth(new Date(year, month - 1))}
        >
          <ChevronLeft size={15} />
        </button>

        <div className="habit-calendar__title" data-month-part="title" aria-live="polite">
          {monthCaption(language, year, month)}
        </div>

        <button
          type="button"
          className="habit-calendar__nav-button"
          aria-label={language === 'zh' ? '下个月' : 'Next month'}
          onClick={() => setCurrentMonth(new Date(year, month + 1))}
        >
          <ChevronRight size={15} />
        </button>
      </div>

      <div className="habit-calendar__grid" data-month-part="grid">
        {weekDays.map((day, index) => (
          <div key={index} className="habit-calendar__weekday">
            {day}
          </div>
        ))}

        {Array.from({ length: startingDayOfWeek }).map((_, index) => (
          <div key={`empty-${index}`} className="habit-calendar__empty" />
        ))}

        {Array.from({ length: daysInMonth }).map((_, index) => {
          const day = index + 1
          const dateKey = toDateKey(year, month, day)
          const completed = doneDays.has(dateKey)
          // Never join Saturday to an unrelated cell across a grid wrap.
          const sameRow = index > 0 && (index + startingDayOfWeek) % 7 !== 0
          const isFuture = dateKey > today
          const isToday = dateKey === today
          return (
            <button
              key={dateKey}
              aria-label={dateKey}
              aria-pressed={completed}
              aria-current={isToday ? 'date' : undefined}
              type="button"
              aria-busy={pending === dateKey}
              disabled={isFuture || !!pending}
              // Done = ink, missed = bare paper, future = pencil, today = pen.
              className={`habit-calendar__day ${isFuture ? 'is-future' : ''} ${isToday ? 'is-today' : ''} ${completed ? 'is-completed' : ''}`}
              onClick={() => void onToggleCompletion(dateKey)}
            >
              {sameRow && (
                <span aria-hidden="true" className="habit-bridge"
                  data-joined={completed && !isFuture && doneDays.has(toDateKey(year, month, day - 1))} />
              )}
              {day}
            </button>
          )
        })}
      </div>
    </div>
  )
}
