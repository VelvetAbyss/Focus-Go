import { useRef, useState } from 'react'
import { useI18n } from '../i18n/useI18n'
import { useAuthGate } from '../../features/auth/AuthGateContext'
import { useSharedFocusTimer } from '../../features/focus/useSharedFocusTimer'
import { setFocusTaskId } from '../../features/focus/focusTask'
import { tasksRepo } from '../../data/repositories/tasksRepo'
import { getTaskDateRange } from '../../features/tasks/domain/taskRules'
import { schedulePatch } from '../../features/tasks/domain/taskSchedule'
import { emitTasksChanged } from '../../features/tasks/taskSync'
import { useToast } from './toast/toast'
import type { TaskItem } from '../../data/models/types'
import './commandTaskActions.css'

export default function CommandTaskActions({ task, close }: { task: TaskItem; close: () => void }) {
  const { language, t } = useI18n()
  const zh = language === 'zh'
  const { requireAuth } = useAuthGate()
  const toast = useToast()
  const { state, startForTask } = useSharedFocusTimer({ defaultDurationMinutes: 25 })
  const [date, setDate] = useState<string>()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const from = task.dueDate ?? getTaskDateRange(task)?.startDate
  const locked = state.running || state.status === 'paused' || state.starting
  const execute = (op: 'focus' | 'done' | 'move') =>
    requireAuth(() => {
      if (pending.current) return
      pending.current = true
      setBusy(true)
      void (async () => {
        const current = (await tasksRepo.list()).find((row) => row.id === task.id)
        if (
          !current ||
          current.updatedAt !== task.updatedAt ||
          current.status === 'done' ||
          current.status === 'dropped'
        )
          throw Error('Stale result')
        if (op === 'focus') {
          if (locked) return
          if (!(await startForTask(state.durationMinutes, current.id))) return
          setFocusTaskId(current.id)
        } else {
          if (op === 'done') {
            if (!(await tasksRepo.updateStatus(task.id, 'done', task.updatedAt))) throw Error('Task not found')
          } else {
            if (!date) return
            await tasksRepo.updateFields(
              task.id,
              from ? schedulePatch(task, from, date, 'move') : { dueDate: date },
              task.updatedAt,
            )
          }
          emitTasksChanged('command-palette:' + op)
        }
        toast.push({
          variant: 'success',
          message:
            op === 'done'
              ? t('tasks.completedToast', { title: task.title })
              : op === 'move'
                ? task.title + ' · ' + date
                : task.title + ' · ' + state.durationMinutes + ' min',
        })
        close()
      })()
        .catch(() => toast.push({ variant: 'error', message: t('tasks.flow.mutationFailed') }))
        .finally(() => {
          pending.current = false
          setBusy(false)
        })
    })
  return (
    <div
      className="command-task-ops"
      role="group"
      aria-label={task.title}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') event.stopPropagation()
      }}
    >
      <span title={task.title}>{task.title}</span>
      {date !== undefined ? (
        <>
          <input
            type="date"
            aria-label={zh ? '新日期' : 'New date'}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
          <button type="button" onClick={() => execute('move')} disabled={busy || !date || date === from}>
            {zh ? '确认改期' : 'Save date'}
          </button>
          <button type="button" disabled={busy} onClick={() => setDate(undefined)}>
            {zh ? '取消' : 'Cancel'}
          </button>
        </>
      ) : (
        <>
          <button type="button" disabled={busy} onClick={() => setDate(from ?? '')}>
            {zh ? '改期' : 'Reschedule'}
          </button>
          <button type="button" disabled={busy} onClick={() => execute('done')}>
            {t('tasks.action.done')}
          </button>
          <button type="button" disabled={busy || locked} onClick={() => execute('focus')}>
            {locked
              ? zh
                ? '已有专注'
                : 'Timer busy'
              : t('focus.task.start') + ' · ' + state.durationMinutes + ' min'}
          </button>
        </>
      )}
    </div>
  )
}
