import { useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/useI18n'
import { useAuthGate } from '../../features/auth/AuthGateContext'
import type { useSharedFocusTimer } from '../../features/focus/useSharedFocusTimer'
import { setFocusTaskId } from '../../features/focus/focusTask'
import { tasksRepo } from '../../data/repositories/tasksRepo'
import { getTaskDateRange } from '../../features/tasks/domain/taskRules'
import { schedulePatch } from '../../features/tasks/domain/taskSchedule'
import { emitTasksChanged } from '../../features/tasks/taskSync'
import { useToast } from './toast/toast'
import type { TaskItem } from '../../data/models/types'
import './commandTaskActions.css'

type TaskAction = 'focus' | 'done' | 'move'

export default function CommandTaskActions({ task, close, timer }: {
  task: TaskItem
  close: () => void
  timer: ReturnType<typeof useSharedFocusTimer>
}) {
  const { language, t } = useI18n()
  const zh = language === 'zh'
  const { requireAuth } = useAuthGate()
  const toast = useToast()
  const { state, startForTask } = timer
  const [date, setDate] = useState<string>()
  const [busy, setBusy] = useState<TaskAction | null>(null)
  const mounted = useRef(false)
  const reschedule = useRef<HTMLButtonElement>(null)
  const dateInput = useRef<HTMLInputElement>(null)
  const editing = date !== undefined
  const wasEditing = useRef(false)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useLayoutEffect(() => {
    if (editing) dateInput.current?.focus({ preventScroll: true })
    else if (wasEditing.current) reschedule.current?.focus({ preventScroll: true })
    wasEditing.current = editing
  }, [editing])
  const pending = useRef(false)
  const from = task.dueDate ?? getTaskDateRange(task)?.startDate
  const locked = timer.loadState !== 'ready' || state.running || state.status === 'paused' || state.starting
  const execute = (op: TaskAction) =>
    requireAuth(() => {
      if (pending.current) return
      pending.current = true
      setBusy(op)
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
        // A slow save can finish after the user opened a different result or palette.
        if (mounted.current) close()
      })()
        .catch(() => toast.push({ variant: 'error', message: t('tasks.flow.mutationFailed') }))
        .finally(() => {
          pending.current = false
          if (mounted.current) setBusy(null)
        })
    })
  return (
    <div
      className="command-task-ops"
      role="group"
      aria-label={task.title}
      data-editing-date={editing || undefined}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          if (!editing || event.nativeEvent.isComposing || event.keyCode === 229) return
          event.preventDefault()
          if (!pending.current) setDate(undefined)
        }
        event.stopPropagation()
      }}
    >
      <span title={task.title}>{task.title}</span>
      {editing ? (
        <div className="command-task-ops__controls is-editing fg-reveal">
          <input
            ref={dateInput}
            type="date"
            aria-label={zh ? '新日期' : 'New date'}
            value={date}
            disabled={Boolean(busy)}
            onChange={event => setDate(event.target.value)}
          />
          <button
            type="button"
            className="fg-action is-primary"
            aria-busy={busy === 'move'}
            onClick={() => execute('move')}
            disabled={Boolean(busy) || !date || date === from}
          >
            {zh ? '确认改期' : 'Save date'}
          </button>
          <button type="button" disabled={Boolean(busy)} onClick={() => setDate(undefined)}>
            {zh ? '取消' : 'Cancel'}
          </button>
        </div>
      ) : (
        <div className="command-task-ops__controls">
          <button ref={reschedule} type="button" disabled={Boolean(busy)} onClick={() => setDate(from ?? '')}>
            {zh ? '改期' : 'Reschedule'}
          </button>
          <button
            type="button"
            className="fg-action"
            aria-busy={busy === 'done'}
            disabled={Boolean(busy)}
            onClick={() => execute('done')}
          >
            {t('tasks.action.done')}
          </button>
          <button
            type="button"
            className="fg-action"
            aria-busy={busy === 'focus'}
            disabled={Boolean(busy) || locked}
            onClick={() => execute('focus')}
          >
            {locked
              ? zh
                ? '已有专注'
                : 'Timer busy'
              : t('focus.task.start') + ' · ' + state.durationMinutes + ' min'}
          </button>
        </div>
      )}
    </div>
  )
}
