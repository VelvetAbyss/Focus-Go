import type { TaskItem } from '../tasks.types'
import { getTaskDateRange } from './taskRules'
import { addDaysToKey, daysBetweenKeys } from './taskRecurrence'
import { createId } from '../../../shared/utils/ids'

export type ScheduleMode = 'move' | 'start' | 'end' | 'copy'
export type Edit = { task: TaskItem; patch: Partial<TaskItem> }
export function shiftKey(key: string, offset: number, weekdays: boolean) {
  if (!weekdays) return addDaysToKey(key, offset)
  let next = key
  for (let remaining = Math.abs(offset); remaining > 0; ) {
    next = addDaysToKey(next, Math.sign(offset))
    const day = new Date(next + 'T12:00:00').getDay()
    if (day !== 0 && day !== 6) remaining--
  }
  return next
}

export function schedulePatch(task: TaskItem, from: string, to: string, mode: ScheduleMode): Partial<TaskItem> {
  const range = getTaskDateRange(task)
  if (!range) return {}
  const anchor = mode === 'end' ? range.endDate : mode === 'start' ? range.startDate : from
  if (anchor === to && mode !== 'copy') return {}
  const delta = daysBetweenKeys(anchor, to)
  const move = (day?: string) => day && addDaysToKey(day, delta)
  const patch: Partial<TaskItem> = {}
  if (mode === 'start' || mode === 'end') {
    patch.startDate = mode === 'start' ? to : range.startDate
    patch.endDate = mode === 'end' ? to : range.endDate
    if (patch.startDate > patch.endDate) return {}
    if (mode === 'end' && task.dueDate === range.endDate) patch.dueDate = to
  } else {
    if (task.startDate) patch.startDate = move(task.startDate)
    if (task.endDate) patch.endDate = move(task.endDate)
    if (task.dueDate) patch.dueDate = move(task.dueDate)
  }
  if (task.recurrence && patch.dueDate && ['yearly', 'monthly'].includes(task.recurrence.frequency)) {
    patch.recurrence = { ...task.recurrence, monthDay: Number(patch.dueDate.slice(-2)) }
  }
  if (task.reminderAt && (mode === 'copy' || mode === 'move' || patch.dueDate)) {
    const date = new Date(task.reminderAt)
    date.setDate(date.getDate() + delta)
    patch.reminderAt = date.getTime()
    patch.reminderFiredAt = undefined
    patch.reminderSnoozedUntil = undefined
  }
  return patch
}

export function shiftedTasks(tasks: TaskItem[], days: number, weekdays: boolean): Edit[] {
  if (!Number.isInteger(days) || !days || Math.abs(days) > 365) return []
  return tasks.flatMap((task) => {
    const key = task.dueDate || getTaskDateRange(task)?.startDate
    if (!key || task.status === 'done' || task.status === 'dropped' || task.recurrence) return []
    return [{ task, patch: schedulePatch(task, key, shiftKey(key, days, weekdays), 'move') }]
  })
}

// Preview only concrete reminder collisions and dated prerequisite violations.
export function scheduleConflicts(edits: Edit[], tasks: TaskItem[]) {
  const changes = new Map(edits.map(({ task, patch }) => [task.id, { ...task, ...patch }]))
  const rows = tasks
    .map((task) => changes.get(task.id) ?? task)
    .filter((task) => task.status !== 'done' && task.status !== 'dropped')
  const byId = new Map(rows.map((task) => [task.id, task]))
  const warnings = new Map<string, { reminders: string[]; dependencies: string[] }>()
  const minutes = new Map<number, TaskItem[]>()
  for (const task of rows) {
    if (!task.reminderAt || task.reminderFiredAt) continue
    const minute = Math.floor((task.reminderSnoozedUntil ?? task.reminderAt) / 60000)
    const group = minutes.get(minute) ?? []
    group.push(task)
    minutes.set(minute, group)
  }
  for (const [id, task] of changes) {
    const minute = task.reminderAt && Math.floor(task.reminderAt / 60000)
    const shared = minute ? minutes.get(minute) : undefined
    warnings.set(id, { reminders: shared?.filter((t) => t.id !== id).map((t) => t.title) ?? [], dependencies: [] })
  }
  for (const child of rows) {
    if (!child.startDate) continue
    for (const id of new Set([...(child.dependencyTaskIds ?? []), ...(child.blockedByTaskIds ?? [])])) {
      if (!changes.has(id) && !changes.has(child.id)) continue
      const parent = byId.get(id)
      if (!parent || parent.status === 'waiting') continue
      const end = parent.endDate || parent.dueDate
      if (!end || end <= child.startDate) continue
      warnings.get(id)?.dependencies.push(child.title)
      warnings.get(child.id)?.dependencies.push(parent.title)
    }
  }
  return warnings
}

// Copies are independent, including new identities for the checklist.
export function copyInput(task: TaskItem, patch: Partial<TaskItem>) {
  const draft = { ...task, ...patch }
  return {
    title: draft.title,
    description: draft.description,
    priority: draft.priority,
    status: 'todo' as const,
    projectId: draft.projectId,
    ownerId: draft.ownerId,
    collaboratorIds: draft.collaboratorIds,
    tags: [...draft.tags],
    startDate: draft.startDate,
    endDate: draft.endDate,
    dueDate: draft.dueDate,
    reminderAt: draft.reminderAt,
    subtasks: draft.subtasks.map((s) => ({ id: createId(), title: s.title, done: false })),
  }
}
