import * as React from 'react'
import type { DateRange } from 'react-day-picker'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import {
  normalizeDateRangeKeys,
  parseDateKeyToLocalDate,
  toDateKey,
} from './datePicker/dateKey'
import { formatRangeEnd } from './datePicker/dateLocale'
import { useI18n } from '../i18n/useI18n'

type DateRangeValue = {
  startDate: string | null
  endDate: string | null
}

export interface DateRangePickerProps {
  value?: {
    startDate?: string | null
    endDate?: string | null
  }
  onChange: (next: DateRangeValue) => void
  placeholder?: string
  className?: string
  ariaLabel?: string
  popoverClassName?: string
  allowOpenEnd?: boolean
}

export function DateRangePicker({
  value,
  onChange,
  placeholder,
  className,
  ariaLabel,
  popoverClassName,
  allowOpenEnd = true,
}: DateRangePickerProps) {
  const { t, language } = useI18n()
  const [open, setOpen] = React.useState(false)
  void allowOpenEnd

  const committedSelection = React.useMemo<DateRange | undefined>(() => {
    const from = parseDateKeyToLocalDate(value?.startDate)
    const to = parseDateKeyToLocalDate(value?.endDate)
    if (!from) return undefined
    if (!to) return { from, to: undefined }
    return to < from ? { from: to, to: from } : { from, to }
  }, [value?.endDate, value?.startDate])

  const [firstDay, setFirstDay] = React.useState<Date>()
  React.useEffect(() => setFirstDay(undefined), [committedSelection])
  const selected = firstDay ? { from: firstDay, to: undefined } : committedSelection

  const triggerText =
    committedSelection?.from && committedSelection.to && value?.startDate !== value?.endDate
      ? `${formatRangeEnd(committedSelection.from, language)} – ${formatRangeEnd(committedSelection.to, language)}`
      : committedSelection?.from
        ? formatRangeEnd(committedSelection.from, language)
        : placeholder ?? t('tasks.drawer.selectRange')

  // DayPicker also returns a complete one-day range on the first click.
  // Count explicit picks so a replacement never inherits an old endpoint.
  const handleSelect = (_range: DateRange | undefined, day: Date) => {
    if (!firstDay) {
      setFirstDay(day)
      return
    }
    onChange(normalizeDateRangeKeys(toDateKey(firstDay), toDateKey(day)))
    setOpen(false)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setFirstDay(undefined)
        setOpen(nextOpen)
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          data-empty={!committedSelection?.from}
          className={cn(
            'h-auto min-h-11 w-full min-w-0 max-w-full justify-start rounded-[var(--radius-xs)] border-[var(--border)] bg-[var(--bg-muted)] px-3 py-2.5 text-left text-body font-normal text-[var(--text-primary)] shadow-none',
            'data-[empty=true]:text-ink-3 hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]',
            className,
          )}
          aria-label={ariaLabel}
        >
          <span className="truncate">{triggerText}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className={cn(
          'max-h-[calc(var(--radix-popover-content-available-height)/var(--overlay-scale,1))] w-auto overflow-y-auto overscroll-contain p-3 data-[state=closed]:!animate-none motion-reduce:!animate-none',
          popoverClassName,
        )}
        align="start"
        collisionPadding={8}
        aria-label={t('tasks.drawer.dateRange')}
      >
        <Calendar
          mode="range"
          defaultMonth={committedSelection?.from}
          selected={selected}
          onSelect={handleSelect}
          showOutsideDays={false}
          className="w-[260px] p-0"
          classNames={{
            weekdays: 'grid grid-cols-7 [&>th]:w-full',
            week: 'grid grid-cols-7 [&>td]:w-full',
            selected: firstDay ? 'day-selected' : 'bg-paper-sunken first:rounded-l-md last:rounded-r-md',
          }}
          numberOfMonths={1}
        />
        <p role="status" className="mt-2 border-t border-[var(--border)] pt-2 text-center text-meta text-muted-foreground">
          {firstDay
            ? t('tasks.drawer.pickRangeEnd', { date: formatRangeEnd(firstDay, language) })
            : t('tasks.drawer.pickRangeStart')}
        </p>
      </PopoverContent>
    </Popover>
  )
}
