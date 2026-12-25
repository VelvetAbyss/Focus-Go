import { useRef, useState } from 'react'
import Dialog from '../../../shared/ui/Dialog'
import { useI18n } from '../../../shared/i18n/useI18n'
import { useToast } from '../../../shared/ui/toast/toast'
import type { TaskItem } from '../tasks.types'
import { shiftedTasks, scheduleConflicts } from '../domain/taskSchedule'
import { applyEdits } from '../application/taskEdits'
import { getTaskDateRange } from '../domain/taskRules'
import './taskOperations.css'

import { toRecurrenceDateKey } from '../domain/taskRecurrence'

function when(task: TaskItem, zh: boolean) {
  const span = getTaskDateRange(task)
  if (!span) return '—'
  const parts = [span.startDate]
  if (span.startDate !== span.endDate) parts.push(span.endDate)
  if (task.dueDate && task.dueDate !== span.endDate) parts.push('◎ ' + task.dueDate)
  const date = parts.join(' – ')
  if (!task.reminderAt) return date
  const reminder = new Date(task.reminderAt)
  const day = toRecurrenceDateKey(reminder)
  const at = (parts.includes(day) && parts.length === 1 ? '' : day + ' ') + reminder.toTimeString().slice(0, 5)
  return date + (zh ? ' 提醒 ' : ' at ') + at
}

export default function ShiftTasks({
  tasks,
  allTasks,
  close,
}: {
  tasks: TaskItem[]
  allTasks: TaskItem[]
  close: () => void
}) {
  const { language, t } = useI18n()
  const zh = language === 'zh'
  const toast = useToast()
  const [days, setDays] = useState('2')
  const [weekdays, setWeekdays] = useState(true)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const changes = shiftedTasks(tasks, Number(days), weekdays)
  const conflicts = scheduleConflicts(changes, allTasks)
  const submit = async () => {
    if (lock.current || !changes.length) return
    lock.current = true
    setBusy(true)
    const { reverse, failed } = await applyEdits(changes)
    const message = zh ? `已改期 ${reverse.length} 项` : `Rescheduled ${reverse.length}`
    toast.push({
      message: failed.length
        ? message +
          (zh ? `，${failed.length} 项未修改，请刷新核对` : `, ${failed.length} skipped. Refresh to check.`)
        : message,
      variant: failed.length ? 'error' : 'success',
      actionLabel: reverse.length ? t('tasks.undo') : undefined,
      onAction: async () => {
        const result = await applyEdits(reverse)
        if (result.failed.length) toast.push({ variant: 'error', message: t('tasks.flow.mutationFailed') })
      },
    })
    close()
  }
  return (
    <Dialog
      open
      title={zh ? '整体改期' : 'Shift task dates'}
      onClose={() => {
        if (!lock.current) close()
      }}
    >
      <div className="task-ops">
        <div className="task-ops__shift">
          <label>
            {zh ? '天数（负数提前）' : 'Days (negative for earlier)'}
            <input
              type="number"
              min="-365"
              max="365"
              value={days}
              disabled={busy}
              onChange={(e) => setDays(e.target.value)}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={weekdays}
              disabled={busy}
              onChange={(e) => setWeekdays(e.target.checked)}
            />{' '}
            {zh ? '跳过周末' : 'Skip weekends'}
          </label>
        </div>
        {weekdays && (
          <small>
            {zh
              ? '按截止日（没有则按开始日）跳过周末，保留任务跨度。'
              : 'Count weekdays from the due date or, if absent, the start date. Keep the original span.'}
          </small>
        )}
        <div className="task-ops__rows">
          {changes.map(({ task, patch }) => {
            const issue = conflicts.get(task.id)
            return (
              <div key={task.id}>
                <strong>{task.title}</strong>
                <small>
                  {when(task, zh)} → {when({ ...task, ...patch }, zh)}
                </small>
                {issue?.reminders.length ? (
                  <small className="task-ops__warning">
                    {zh ? '提醒时间相同 · ' : 'Same reminder time · '}
                    {issue.reminders.join('、')}
                  </small>
                ) : null}
                {issue?.dependencies.length ? (
                  <small className="task-ops__warning">
                    {zh ? '前后任务日期冲突 · ' : 'Dependency overlap · '}
                    {issue.dependencies.join('、')}
                  </small>
                ) : null}
              </div>
            )
          })}
        </div>
        {tasks.length > changes.length && (
          <p>
            {zh
              ? '跳过重复、已关闭及无日期任务。请输入 1–365 或对应负数。'
              : 'Repeating, closed and undated tasks are excluded. Use ±1–365 days.'}
          </p>
        )}
        <div className="task-ops__actions">
          <button className="is-primary" disabled={!changes.length || busy} onClick={() => void submit()}>
            {busy ? '…' : zh ? `确认改期 ${changes.length} 项` : `Move ${changes.length} tasks`}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
