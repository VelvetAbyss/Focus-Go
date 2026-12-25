import { useEffect, useRef, useState, type PointerEvent as ReactPointer } from 'react'
import { tasksRepo } from '../../data/repositories/tasksRepo'
import { useToast } from '../../shared/ui/toast/toast'
import { useI18n } from '../../shared/i18n/useI18n'
import Dialog from '../../shared/ui/Dialog'
import { useAuthGate } from '../auth/AuthGateContext'
import type { TaskItem } from '../tasks/tasks.types'
import { emitTasksChanged } from '../tasks/taskSync'
import { getTaskDisplayRange } from '../tasks/taskDates'
import { copyInput, schedulePatch, type ScheduleMode } from '../tasks/domain/taskSchedule'
import { applyEdits } from '../tasks/application/taskEdits'
import ShiftTasks from '../tasks/components/ShiftTasks'
import './calendarTasks.css'

type Target = { task: TaskItem; from: string; mode: ScheduleMode }
export function useCalendarTasks(tasks: TaskItem[], onOpen: (task: TaskItem) => void) {
  const { language, t } = useI18n()
  const zh = language === 'zh'
  const toast = useToast()
  const { requireAuth } = useAuthGate()
  const [selected, setSelected] = useState(new Set<string>())
  const [batch, setBatch] = useState<TaskItem[]>([])
  const [pick, setPick] = useState<Target>()
  const [day, setDay] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const cancel = useRef<(() => void) | null>(null)
  const suppress = useRef(false)
  const picked = tasks.filter((task) => selected.has(task.id))
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const fail = () => toast.push({ variant: 'error', message: t('tasks.flow.mutationFailed') })
  const run = (change: () => Promise<void>) =>
    requireAuth(() => {
      if (pending.current) return
      pending.current = true
      setBusy(true)
      void change()
        .catch(fail)
        .finally(() => {
          pending.current = false
          setBusy(false)
        })
    })
  const undo = (action: () => Promise<void>) =>
    requireAuth(() => {
      void action().catch(fail)
    })
  const complete = (task: TaskItem) =>
    run(async () => {
      const status = task.status === 'done' ? 'todo' : 'done'
      const saved = await tasksRepo.updateStatus(task.id, status, task.updatedAt)
      if (!saved) throw Error('Missing task')
      emitTasksChanged('calendar:status')
      toast.push({
        message:
          status === 'done' ? t('tasks.completedToast', { title: task.title }) : zh ? '已重新打开' : 'Reopened',
        actionLabel: t('tasks.undo'),
        onAction: () =>
          undo(async () => {
            if (!(await tasksRepo.updateStatus(task.id, task.status, saved.updatedAt))) return fail()
            emitTasksChanged('calendar:undo-status')
          }),
      })
    })
  const changeDate = ({ task, from, mode }: Target, to: string) =>
    run(async () => {
      const range = getTaskDisplayRange(task)
      const anchor = mode === 'end' ? range?.endDate : mode === 'start' ? range?.startDate : from
      if (mode !== 'copy' && to === anchor) {
        setPick(undefined)
        return
      }
      const patch = schedulePatch(task, from, to, mode)
      if (!Object.keys(patch).length) {
        toast.push({ variant: 'error', message: zh ? '结束日不能早于开始日' : 'End cannot precede start' })
        return
      }
      if (mode === 'copy') {
        await tasksRepo.add(copyInput(task, patch))
        emitTasksChanged('calendar:duplicate')
        toast.push({ message: zh ? '已复制为独立任务' : 'Copied as a separate task' })
      } else {
        const { reverse } = await applyEdits([{ task, patch }])
        if (!reverse.length) return fail()
        toast.push({
          message: (zh ? '已改期 · ' : 'Rescheduled · ') + to,
          actionLabel: t('tasks.undo'),
          onAction: () =>
            undo(async () => {
              if ((await applyEdits(reverse)).failed.length) fail()
            }),
        })
      }
      setPick(undefined)
    })

  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (cancel.current) cancel.current()
      else if (!batch.length && !pick) setSelected(new Set())
    }
    document.addEventListener('keydown', escape)
    return () => {
      cancel.current?.()
      document.removeEventListener('keydown', escape)
    }
  }, [batch, pick])

  function start(e: ReactPointer<HTMLElement>, target?: Target) {
    if (e.button !== 0 || !e.isPrimary || pending.current || cancel.current) return
    if (!target && (e.pointerType === 'touch' || (e.target as HTMLElement).closest('[data-task-chip]'))) return
    const grid = e.currentTarget.closest<HTMLElement>('.calendar-month-grid')
    if (!grid) return
    const { clientX: x, clientY: y, pointerId } = e
    let active = false
    let over: HTMLElement | null = null
    const copy = e.altKey
    const box = document.createElement('div')
    box.className = 'calendar-drag-box'
    const chips = target ? [] : Array.from(grid.querySelectorAll<HTMLElement>('[data-task-chip]'))
    const found = new Set<string>()
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return
      const dx = event.clientX - x,
        dy = event.clientY - y
      if (!active && Math.hypot(dx, dy) < 6) return
      if (!active) {
        active = true
        if (event.type === 'pointermove' && event.buttons) grid.setPointerCapture?.(pointerId)
        grid.classList.add('is-scheduling')
        document.body.append(box)
      }
      if (target) {
        over?.classList.remove('is-drop-date')
        const el = document
          .elementFromPoint(event.clientX, event.clientY)
          ?.closest<HTMLElement>('[data-calendar-date]')
        over = el && grid.contains(el) ? el : null
        over?.classList.add('is-drop-date')
        box.classList.add('is-caption')
        box.textContent =
          ((event.altKey || copy) && target.mode === 'move' ? (zh ? '复制 · ' : 'Copy · ') : '') +
          (over?.dataset.calendarDate ?? '—')
        Object.assign(box.style, {
          left: Math.min(innerWidth - 150, event.clientX + 12) + 'px',
          top: Math.max(4, event.clientY - 42) + 'px',
        })
      } else {
        const left = Math.min(x, event.clientX),
          top = Math.min(y, event.clientY)
        Object.assign(box.style, {
          left: left + 'px',
          top: top + 'px',
          width: Math.abs(dx) + 'px',
          height: Math.abs(dy) + 'px',
        })
        found.clear()
        for (const chip of chips) {
          const r = chip.getBoundingClientRect()
          const hit =
            r.width > 0 &&
            r.right >= left &&
            r.left <= left + Math.abs(dx) &&
            r.top <= top + Math.abs(dy) &&
            r.bottom >= top
          chip.classList.toggle('is-in-box', hit)
          if (hit) found.add(chip.dataset.taskChip!)
        }
      }
    }
    const stop = () => {
      cancel.current = null
      grid.classList.remove('is-scheduling')
      box.remove()
      over?.classList.remove('is-drop-date')
      chips.forEach((chip) => chip.classList.remove('is-in-box'))
      grid.removeEventListener('lostpointercapture', stop)
      if (grid.hasPointerCapture?.(pointerId)) grid.releasePointerCapture(pointerId)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('blur', stop)
      if (active) {
        suppress.current = true
        setTimeout(() => {
          suppress.current = false
        }, 0)
      }
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      if (active) move(ev)
      const dest = over?.dataset.calendarDate
      stop()
      if (!active) return
      if (!target) {
        setSelected(found)
        return
      }
      const duplicate = (ev.altKey || copy) && target.mode === 'move'
      if (dest && (dest !== target.from || duplicate))
        changeDate(duplicate ? { ...target, mode: 'copy' } : target, dest)
    }
    cancel.current = stop
    grid.addEventListener('lostpointercapture', stop)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('blur', stop)
  }
  const labels = zh
    ? { move: '移动到', start: '调整开始日', end: '调整结束日', copy: '复制到' }
    : { move: 'Move to', start: 'Set start', end: 'Set end', copy: 'Copy to' }
  const openPick = (task: TaskItem, from: string, mode: ScheduleMode = 'move') => {
    setPick({ task, from, mode })
    setDay(from)
  }
  const chip = (task: TaskItem, date: string, color: string, future: boolean) => {
    const range = getTaskDisplayRange(task)
    const handle = (mode: 'start' | 'end') => (
      <span
        className={'cal-resize cal-resize--' + mode}
        data-edge={mode}
        title={labels[mode]}
        aria-hidden="true"
      />
    )
    return (
      <button
        type="button"
        key={task.id}
        data-task-chip={task.id}
        aria-pressed={selected.has(task.id)}
        title={
          zh ? '拖动改期 · Option/Alt 拖动复制 · Shift 多选' : 'Drag to move · Alt-drag to copy · Shift to select'
        }
        className={
          'calendar-chip calendar-chip--task' +
          (task.status === 'done' ? ' calendar-chip--task-done' : future ? ' calendar-chip--planned' : '')
        }
        style={task.status === 'done' ? undefined : { ['--chip-color' as string]: color }}
        onPointerDown={(event) => {
          event.stopPropagation()
          start(event, {
            task,
            from: date,
            mode: ((event.target as HTMLElement).dataset.edge as ScheduleMode) || 'move',
          })
        }}
        onDoubleClick={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          if (suppress.current) return
          const mode = (event.target as HTMLElement).dataset.edge as ScheduleMode | undefined
          if (event.shiftKey || event.metaKey || event.ctrlKey) toggle(task.id)
          else if (mode) openPick(task, date, mode)
          else onOpen(task)
        }}
      >
        {range?.startDate === date && handle('start')}
        {task.title || t('calendar.untitled')}
        {range?.endDate === date && handle('end')}
      </button>
    )
  }
  return {
    chip,
    start,
    suppress,
    complete,
    busy,
    openPick,
    toggle,
    selected,
    selection: picked.length > 0 && !batch.length && (
      <div className="calendar-selection" role="group">
        <button onClick={() => requireAuth(() => setBatch(picked))}>
          {zh ? '整体改期' : 'Reschedule'} · {picked.length}
        </button>
        <button onClick={() => setSelected(new Set())}>{zh ? '取消' : 'Cancel'}</button>
      </div>
    ),
    panel: (
      <>
        {batch.length > 0 && (
          <ShiftTasks
            tasks={batch}
            allTasks={tasks}
            close={() => {
              setBatch([])
              setSelected(new Set())
            }}
          />
        )}
        {pick && (
          <Dialog
            open
            title={pick.task.title}
            onClose={() => {
              if (!pending.current) setPick(undefined)
            }}
          >
            <div className="task-ops">
              <select
                aria-label={zh ? '调整方式' : 'Operation'}
                disabled={busy}
                value={pick.mode}
                onChange={(event) => {
                  const mode = event.target.value as ScheduleMode
                  const range = getTaskDisplayRange(pick.task)
                  setDay(
                    mode === 'start'
                      ? (range?.startDate ?? pick.from)
                      : mode === 'end'
                        ? (range?.endDate ?? pick.from)
                        : pick.from,
                  )
                  setPick({ ...pick, mode })
                }}
              >
                {Object.entries(labels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <label>
                {labels[pick.mode]}
                <input type="date" value={day} disabled={busy} onChange={(e) => setDay(e.target.value)} />
              </label>
              {pick.mode === 'copy' && (
                <small>
                  {zh
                    ? '复制标题、描述、日期、提醒和清单，作为独立待办。'
                    : 'Copies title, description, dates, reminder and checklist as an independent task.'}
                </small>
              )}
              <div className="task-ops__actions">
                <button className="is-primary" disabled={!day || busy} onClick={() => changeDate(pick, day)}>
                  {zh ? '确认' : 'Confirm'}
                </button>
              </div>
            </div>
          </Dialog>
        )}
      </>
    ),
  }
}
