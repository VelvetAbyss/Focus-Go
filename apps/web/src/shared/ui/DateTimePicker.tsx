import * as React from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { useI18n } from '../i18n/useI18n'
import { normalizeTimeKey, parseDateKeyToLocalDate, toDateKey } from './datePicker/dateKey'
import { formatPickedDate } from './datePicker/dateLocale'

export interface DateTimePickerProps {
  dateValue?: string | null
  timeValue?: string | null
  onDateChange: (date: string | null) => void
  onTimeChange: (time: string | null) => void
  placeholder?: string
  className?: string
  triggerClassName?: string
  ariaLabel?: string
  popoverClassName?: string
}

const TIME_OPTIONS = Array.from({ length: 24 * 12 }, (_, idx) => {
  const totalMinutes = idx * 5
  const hours = `${Math.floor(totalMinutes / 60)}`.padStart(2, '0')
  const minutes = `${totalMinutes % 60}`.padStart(2, '0')
  return `${hours}:${minutes}`
})

const QUICK_TIME_PRESETS = ['09:00', '12:00', '14:00', '16:00', '18:00', '21:00']

const FULL_TIME_KEY_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

// Accepts: "9" -> "09:00", "930" -> "09:30", "9:30" -> "09:30", "0930" -> "09:30"
const coerceTypedTime = (raw: string): string | null => {
  const match = /^(?:(\d{1,2})[:：]?(\d{2})|(\d{1,2}))$/.exec(raw.trim())
  if (!match) return null
  const hours = (match[1] ?? match[3]).padStart(2, '0')
  const candidate = `${hours}:${match[2] ?? '00'}`
  return FULL_TIME_KEY_RE.test(candidate) ? candidate : null
}

export function DateTimePicker({
  dateValue,
  timeValue,
  onDateChange,
  onTimeChange,
  placeholder,
  className,
  triggerClassName,
  ariaLabel,
  popoverClassName,
}: DateTimePickerProps) {
  const { t, language } = useI18n()
  const [dateOpen, setDateOpen] = React.useState(false)
  const [timeOpen, setTimeOpen] = React.useState(false)
  const [showAllTimes, setShowAllTimes] = React.useState(false)
  const selectedDate = React.useMemo(() => parseDateKeyToLocalDate(dateValue), [dateValue])
  const normalizedTime = normalizeTimeKey(timeValue)
  const [typedTime, setTypedTime] = React.useState<string>(normalizedTime ?? '')
  const dateLabel = selectedDate ? formatPickedDate(selectedDate, language) : placeholder ?? t('tasks.drawer.selectDatePlaceholder')
  const timeLabel = normalizedTime ?? t('tasks.drawer.selectTime')

  const [invalid, setInvalid] = React.useState(false)
  const hintId = React.useId()
  const optionsId = React.useId()
  const optionsRef = React.useRef<HTMLDivElement>(null)
  const [cursor, setCursor] = React.useState(0)

  React.useEffect(() => {
    if (timeOpen) {
      setTypedTime(normalizedTime ?? '')
      setInvalid(false)
      setShowAllTimes(false)
    }
  }, [timeOpen, normalizedTime])

  // The full list is one Tab stop. Arrow keys follow its three columns.
  React.useEffect(() => {
    if (showAllTimes) optionsRef.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus()
  }, [showAllTimes, cursor])

  const moveCursor = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const last = TIME_OPTIONS.length - 1
    const targets: Record<string, number> = {
      ArrowLeft: cursor - 1, ArrowRight: cursor + 1, ArrowUp: cursor - 3, ArrowDown: cursor + 3,
      Home: 0, End: last,
    }
    if (!Object.hasOwn(targets, event.key)) return
    event.preventDefault()
    setCursor(Math.min(last, Math.max(0, targets[event.key])))
  }

  const selectTime = (time: string | null) => {
    if (time !== normalizedTime) onTimeChange(time)
    setTimeOpen(false)
  }

  const commitTyped = () => {
    const time = coerceTypedTime(typedTime)
    if (!time && typedTime.trim()) {
      setInvalid(true)
      return
    }
    selectTime(time)
  }

  // Moving focus inside the panel must not submit a partial edit before a click.
  const handleTimeOpenChange = (open: boolean) => {
    if (!open && timeOpen && typedTime !== (normalizedTime ?? '')) commitTyped()
    setTimeOpen(open)
  }

  return (
    <FieldGroup className={cn('flex-row flex-wrap items-end gap-2', className)}>
      <Field className="min-w-0 flex-1 gap-1">
        <FieldLabel>{t('tasks.drawer.date')}</FieldLabel>
        <Popover open={dateOpen} onOpenChange={setDateOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              data-empty={!selectedDate}
              aria-label={ariaLabel}
              className={cn(
                'data-[empty=true]:text-muted-foreground w-full min-w-0 max-w-full justify-between text-left font-normal',
                triggerClassName,
              )}
            >
              <span className="truncate">{dateLabel}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent
            className={cn(
              'max-h-[calc(var(--radix-popover-content-available-height)/var(--overlay-scale,1))] w-auto overflow-y-auto overscroll-contain p-0 data-[state=closed]:!animate-none motion-reduce:!animate-none',
              popoverClassName,
            )}
            align="start"
            collisionPadding={8}
          >
            <Calendar
              mode="single"
              selected={selectedDate}
              defaultMonth={selectedDate}
              showOutsideDays={false}
              onSelect={(date) => {
                if (!date) return
                onDateChange(toDateKey(date))
                setDateOpen(false)
              }}
            />
          </PopoverContent>
        </Popover>
      </Field>
      <Field className="w-[148px] min-w-[132px] shrink-0 gap-1">
        <FieldLabel>{t('tasks.drawer.time')}</FieldLabel>
        <Popover open={timeOpen} onOpenChange={handleTimeOpenChange}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              data-empty={!normalizedTime}
              aria-label={t('tasks.drawer.time')}
              className={cn(
                'data-[empty=true]:text-muted-foreground w-full min-w-0 max-w-full justify-between text-left font-normal',
                triggerClassName,
              )}
            >
              <span className="truncate">{timeLabel}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent
            className={cn(
              'flex max-h-[calc(var(--radix-popover-content-available-height)/var(--overlay-scale,1))] w-64 max-w-[calc(100vw-2rem)] flex-col overflow-y-auto overscroll-contain p-3 data-[state=closed]:!animate-none motion-reduce:!animate-none',
              popoverClassName,
            )}
            align="end"
            collisionPadding={8}
            aria-label={t('tasks.drawer.time')}
            onEscapeKeyDown={(event) => {
              event.preventDefault()
              setTimeOpen(false)
            }}
          >
            <div className="mb-2 flex items-center justify-between gap-2 text-meta">
              <span className="font-semibold">{t('tasks.drawer.time')}</span>
              <span id={hintId} className={invalid ? 'text-tone-urgent' : 'text-muted-foreground'} aria-live="polite">
                {invalid ? t('tasks.drawer.invalidTime') : t('tasks.drawer.timeInputHint')}
              </span>
            </div>
            <input
              type="text"
              inputMode="numeric"
              autoFocus
              value={typedTime}
              placeholder="HH:MM"
              aria-label={t('tasks.drawer.time')}
              aria-describedby={hintId}
              aria-invalid={invalid}
              onChange={(event) => {
                setTypedTime(event.target.value)
                setInvalid(false)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  commitTyped()
                }
              }}
              className="border-input bg-background mb-2 h-9 w-full shrink-0 rounded-md border px-3 text-center text-base tracking-wider tabular-nums"
            />
            <div
              ref={optionsRef}
              id={optionsId}
              onKeyDown={showAllTimes ? moveCursor : undefined}
              role="group"
              aria-label={t(showAllTimes ? 'tasks.drawer.selectTime' : 'tasks.drawer.timeQuickPresets')}
              className="grid max-h-48 min-h-12 grid-cols-3 gap-1 overflow-y-auto overscroll-contain p-1.5"
            >
              {(showAllTimes ? TIME_OPTIONS : QUICK_TIME_PRESETS).map((time, index) => (
                <button
                  key={time}
                  type="button"
                  tabIndex={!showAllTimes || index === cursor ? 0 : -1}
                  aria-pressed={time === normalizedTime}
                  className="hover:bg-muted aria-pressed:bg-foreground aria-pressed:text-background h-8 shrink-0 rounded-md text-sm whitespace-nowrap tabular-nums transition-colors motion-reduce:transition-none"
                  onClick={() => selectTime(time)}
                >
                  {time}
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-expanded={showAllTimes}
              aria-controls={optionsId}
              onClick={() => {
                setCursor(Math.max(0, TIME_OPTIONS.indexOf(coerceTypedTime(typedTime) ?? '')))
                setShowAllTimes(!showAllTimes)
              }}
              className="text-muted-foreground hover:text-foreground mt-1 flex w-full shrink-0 items-center justify-center gap-1 border-t border-[var(--border)] pt-2 pb-1 text-meta"
            >
              {showAllTimes ? t('tasks.drawer.timeHideAll') : t('tasks.drawer.timeShowAll')}
              <ChevronDown aria-hidden className={cn('size-3.5', showAllTimes && 'rotate-180')} />
            </button>
          </PopoverContent>
        </Popover>
      </Field>
    </FieldGroup>
  )
}
