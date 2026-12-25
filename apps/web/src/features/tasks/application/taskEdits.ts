import { tasksRepo } from '../../../data/repositories/tasksRepo'
import { emitTasksChanged } from '../taskSync'
import type { Edit } from '../domain/taskSchedule'
import type { TaskItem } from '../tasks.types'

// Keep per-row receipts. A partial write is never silently reported as success.
export async function applyEdits(edits: Edit[]) {
  const reverse: Edit[] = []
  const failed: Edit[] = []
  for (const edit of edits) {
    const { task, patch } = edit
    try {
      const saved = await tasksRepo.updateFields(task.id, patch, task.updatedAt)
      const undo = Object.fromEntries(Object.keys(patch).map((key) => [key, task[key as keyof TaskItem]]))
      reverse.push({ task: saved, patch: undo })
    } catch {
      failed.push(edit)
    }
  }
  if (reverse.length) emitTasksChanged('tasks:edited')
  return { reverse, failed }
}
