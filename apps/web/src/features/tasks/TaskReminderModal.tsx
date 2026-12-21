import { playTaskStatusSound } from '../../shared/sound/interactionSounds'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlarmClock, Check, ChevronDown } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { buildTaskDetailRoute } from '../../app/routes/routes'
import { tasksRepo } from '../../data/repositories/tasksRepo'
import { useI18n } from '../../shared/i18n/useI18n'
import { emitTasksChanged } from './taskSync'
import { reminderQueueStore, useReminderQueue, type QueuedReminder } from './reminderQueueStore'
import { appIntlLocale } from '../../shared/i18n/format'
import { formatClockMinutes, nextMorning, workStartMinutes } from './reminderSnooze'

const FIVE_MIN = 5 * 60 * 1000
const FIFTEEN_MIN = 15 * 60 * 1000
const ONE_HOUR = 60 * 60 * 1000
const ONE_DAY = 24 * 60 * 60 * 1000

const TaskReminderModal = () => {
  const queue = useReminderQueue()
  const head = queue[0]
  return head ? <ReminderDialog key={`${head.taskId}:${head.firedAt}`} head={head} total={queue.length} /> : null
}

const ReminderDialog = ({ head, total }: { head: QueuedReminder; total: number }) => {
  const { t, language } = useI18n()
  const [busy, setBusy] = useState(false)
  const [snoozeOpen, setSnoozeOpen] = useState(false)

  const totalLabel = useMemo(
    () => (total > 1 ? t('tasks.reminder.queueCounter', { current: 1, total }) : ''),
    [total, t],
  )

  const dismiss = () => {
    reminderQueueStore.dismiss(head.taskId, head.firedAt)
  }

  const handleSnooze = async (nextReminderAt: number) => {
    if (busy) return
    setBusy(true)
    try {
      const updated = await tasksRepo.applyReminder(head.task, { type: 'snooze', until: nextReminderAt })
      if (updated) emitTasksChanged('reminder-snooze')
      dismiss()
    } catch (error) {
      console.error('[TaskReminderModal] snooze failed', error)
    } finally {
      setBusy(false)
    }
  }

  const handleMarkDone = async () => {
    if (busy) return
    setBusy(true)
    try {
      const updated = await tasksRepo.applyReminder(head.task, { type: 'complete' })
      if (updated) playTaskStatusSound(head.task.status, updated.status)
      emitTasksChanged('reminder-mark-done')
      dismiss()
    } catch (error) {
      console.error('[TaskReminderModal] mark done failed', error)
    } finally {
      setBusy(false)
    }
  }

  const dueLabel = head.task.endDate || head.task.dueDate
  const progressPreview = head.task.progressNote?.trim()

  return (
    <Dialog open onOpenChange={(open) => (open || busy ? null : dismiss())}>
      <DialogContent closeLabel={t('common.close')} className="max-w-[440px] grid-cols-1 p-5 sm:p-6">
        <DialogHeader className="text-left">
          <div className="flex min-w-0 items-center justify-between gap-2 pr-9">
            <DialogTitle className="flex items-center gap-2 text-base">
              <AlarmClock className="h-4 w-4 text-tone-warn" />
              {t('tasks.reminder.modalTitle')}
            </DialogTitle>
            {totalLabel ? <span className="text-muted-foreground shrink-0 text-xs">{totalLabel}</span> : null}
          </div>
          <DialogDescription className="text-foreground mt-1 text-base font-semibold [overflow-wrap:anywhere]">
            {head.task.title?.trim() || t('calendar.untitled')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-sm [overflow-wrap:anywhere] empty:hidden">
          {dueLabel ? (
            <p className="text-muted-foreground">
              <span className="font-semibold">{t('tasks.reminder.dueLabel')}{language === 'zh' ? '：' : ': '}</span>
              {new Date(`${dueLabel}T12:00:00`).toLocaleDateString(appIntlLocale(), { month: 'long', day: 'numeric', weekday: 'short' })}
              {head.task.reminderAt ? <span className="ml-2 opacity-70">· {t('tasks.quickAdd.reminder', { time: new Date(head.task.reminderAt).toLocaleTimeString(appIntlLocale(), { hour: '2-digit', minute: '2-digit', hour12: false }) })}</span> : null}
            </p>
          ) : null}
          {!dueLabel && head.task.reminderAt ? (
            <p className="text-muted-foreground">
              {t('tasks.quickAdd.reminder', { time: new Date(head.task.reminderAt).toLocaleTimeString(appIntlLocale(), { hour: '2-digit', minute: '2-digit', hour12: false }) })}
            </p>
          ) : null}
          {progressPreview ? (
            <div className="rounded-md border border-[color-mix(in_srgb,var(--tone-warn)_35%,transparent)] bg-tone-warn-wash px-3 py-2">
              <p className="text-meta font-semibold uppercase tracking-[var(--tracking-caps)] text-tone-warn">
                {t('tasks.drawer.progressTitle')}
              </p>
              <p className="mt-1 line-clamp-4 whitespace-pre-wrap text-ui leading-6 text-[color:var(--text-primary)]">
                {progressPreview}
              </p>
            </div>
          ) : null}
        </div>

        <DialogFooter className="grid grid-cols-2 gap-2 sm:space-x-0 [&>*]:h-auto [&>*]:min-h-10 [&>*]:min-w-0 [&>*]:whitespace-normal [&>*]:px-2">
          <Popover open={snoozeOpen} onOpenChange={setSnoozeOpen}>
            <PopoverTrigger asChild>
              <Button type="button" variant="outline" size="sm" disabled={busy}>
                {t('tasks.reminder.snooze')}
                <ChevronDown className="ml-1 h-3.5 w-3.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="max-h-[var(--radix-popover-content-available-height)] w-44 overflow-y-auto p-1">
              {(
                [
                  { ms: FIVE_MIN, label: t('tasks.reminder.snoozeFiveMin') },
                  { ms: FIFTEEN_MIN, label: t('tasks.reminder.snoozeFifteenMin') },
                  { ms: ONE_HOUR, label: t('tasks.reminder.snoozeOneHour') },
                  { ms: ONE_DAY, label: t('tasks.reminder.snoozeTomorrow') },
                  // A late reminder pushed "a day" comes back late again; this one waits for the morning.
                  (() => {
                    const start = workStartMinutes()
                    const morning = nextMorning(new Date(), start)
                    return {
                      morningStart: start,
                      label: t(morning.today ? 'tasks.reminder.snoozeMorningToday' : 'tasks.reminder.snoozeMorningTomorrow', {
                        time: formatClockMinutes(start),
                      }),
                    }
                  })(),
                ]
              ).map((option) => (
                <button
                  key={option.label}
                  type="button"
                  className="hover:bg-muted w-full rounded-md px-2 py-1.5 text-left text-sm"
                  onClick={() => {
                    setSnoozeOpen(false)
                    const at = 'morningStart' in option
                      ? nextMorning(new Date(), option.morningStart).at.getTime()
                      : Date.now() + option.ms
                    void handleSnooze(at)
                  }}
                >
                  {option.label}
                </button>
              ))}
            </PopoverContent>
          </Popover>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void handleMarkDone()}>
            <Check className="mr-1 h-3.5 w-3.5" />
            {t('tasks.reminder.markDone')}
          </Button>
          <Button asChild type="button" variant="outline" size="sm">
            <Link to={buildTaskDetailRoute(head.taskId)} onClick={event => busy ? event.preventDefault() : dismiss()}>
              {t('tasks.reminder.openInTasks')}
            </Link>
          </Button>
          <Button type="button" size="sm" onClick={dismiss} disabled={busy}>
            {t('tasks.reminder.dismiss')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default TaskReminderModal
