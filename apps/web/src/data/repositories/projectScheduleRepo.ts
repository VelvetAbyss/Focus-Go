import type { TaskItem } from '../models/types'
import { dbService, withTaskSchedule } from '../services/dbService'
import { scheduleConflicts, type Edit } from '../../features/tasks/domain/taskSchedule'

const fields = [
  'startDate',
  'endDate',
  'dueDate',
  'reminderAt',
  'reminderFiredAt',
  'reminderSnoozedUntil',
] as const

function datesOf(task: TaskItem) {
  return Object.fromEntries(fields.map((key) => [key, task[key]])) as Partial<TaskItem>
}

function warningSignature(edits: Edit[], tasks: TaskItem[]) {
  return JSON.stringify(
    [...scheduleConflicts(edits, tasks)].map(([id, issues]) => [
      id,
      issues.dependencies.sort(),
      issues.reminders.sort(),
    ]),
  )
}

// Check the full project snapshot and external conflicts in the same transaction as the writes.
// Only scheduling fields are mutable. Undo uses the saved versions as its new preconditions.
export async function saveProjectSchedule(edits: Edit[], preview?: TaskItem[]): Promise<Edit[]> {
  const projectId = edits[0]?.task.projectId
  if (
    !projectId ||
    edits.some((edit) => edit.task.projectId !== projectId) ||
    new Set(edits.map((e) => e.task.id)).size !== edits.length
  ) {
    throw Error('Invalid task group')
  }
  return withTaskSchedule(async (pending) => {
    const latest = await dbService.tasks.list()
    const byId = new Map(latest.map((task) => [task.id, task]))
    const expected = preview?.filter((task) => task.projectId === projectId) ?? edits.map((edit) => edit.task)
    if (
      preview &&
      (latest.filter((task) => task.projectId === projectId).length !== expected.length ||
        warningSignature(edits, preview) !== warningSignature(edits, latest))
    )
      throw Error('Project changed')
    for (const task of [...expected, ...edits.map((edit) => edit.task)]) {
      const live = byId.get(task.id)
      if (
        !live ||
        pending.has(task.id) ||
        live.projectId !== projectId ||
        live.updatedAt !== task.updatedAt ||
        live.status !== task.status ||
        JSON.stringify(datesOf(live)) !== JSON.stringify(datesOf(task)) ||
        JSON.stringify([live.dependencyTaskIds, live.blockedByTaskIds, live.recurrence]) !==
          JSON.stringify([task.dependencyTaskIds, task.blockedByTaskIds, task.recurrence])
      ) {
        throw Error('Stale schedule')
      }
    }
    const reverse: Edit[] = []
    for (const { task, patch } of edits) {
      const current = byId.get(task.id)!
      if (current.recurrence || ['done', 'waiting', 'dropped'].includes(current.status))
        throw Error('Ineligible task')
      const saved = await dbService.tasks.update({ ...current, ...datesOf({ ...current, ...patch }) })
      reverse.push({ task: saved, patch: datesOf(current) })
    }
    return reverse
  })
}
