import type { TaskItem } from '../../../data/models/types'
import { addDaysToKey, daysBetweenKeys } from '../../tasks/domain/taskRecurrence'
import { isTaskOpen } from '../../tasks/domain/taskRules'
import { schedulePatch, scheduleConflicts, type Edit } from '../../tasks/domain/taskSchedule'
import { downstream, parentsOf, plannedFinish } from './projectInsights'

export type RescheduleMode = 'minimum' | 'together'
export type ScheduleSkip = 'waiting' | 'recurrence' | 'undated' | 'unknown' | 'buffer' | 'existing' | 'cycle'
export type ScheduleLine = {
  task: TaskItem
  offset: number
  slackUsed?: number
  slackLeft?: number
  gapStart?: string
  shortfall?: number
  skipped?: ScheduleSkip
  edit?: Edit
}

function restriction(task: TaskItem): ScheduleSkip | undefined {
  if (task.status === 'waiting') return 'waiting'
  if (task.recurrence) return 'recurrence'
  if (!plannedFinish(task)) return 'undated'
}

// Plan in dependency order so a join uses the latest required date, never the sum of delays.
export function planProjectShift(
  all: TaskItem[],
  root: TaskItem,
  days: number,
  mode: RescheduleMode,
  excluded: ReadonlySet<string>,
) {
  const project = all.filter((task) => task.projectId === root.projectId && isTaskOpen(task))
  const scope = [root, ...downstream(project, root.id)]
  const byId = new Map(scope.map((task) => [task.id, task]))
  const children = new Map<string, TaskItem[]>()
  const degree = new Map<string, number>()
  const queue: TaskItem[] = []
  for (const task of scope) {
    const parents = parentsOf(task).filter((id) => byId.has(id))
    degree.set(task.id, parents.length)
    if (!parents.length) queue.push(task)
    for (const id of parents) {
      const next = children.get(id) ?? []
      next.push(task)
      children.set(id, next)
    }
  }
  const valid =
    !!root.projectId &&
    project.some((t) => t.id === root.id) &&
    Number.isInteger(days) &&
    days > 0 &&
    days <= 365
  const moved = new Map<string, Edit>()
  const lines: ScheduleLine[] = []
  for (const task of queue) {
    for (const child of children.get(task.id) ?? []) {
      const left = degree.get(child.id)! - 1
      degree.set(child.id, left)
      if (!left) queue.push(child)
    }
    const primary = task.id === root.id
    let offset = days
    let skipped = restriction(task)
    if (!skipped && !primary && mode === 'minimum') {
      offset = 0
      if (!task.startDate) skipped = 'unknown'
      else {
        let existing = false
        for (const id of parentsOf(task)) {
          const prior = moved.get(id)
          if (!prior) continue
          const before = plannedFinish(prior.task)!
          const after = plannedFinish({ ...prior.task, ...prior.patch })!
          if (task.startDate < before) existing = true
          else {
            const required = Math.max(0, daysBetweenKeys(task.startDate, after))
            offset = Math.max(offset, required)
          }
        }
        if (existing) skipped = 'existing'
        else if (offset === 0) skipped = 'buffer'
      }
    }
    const row: ScheduleLine = {
      task,
      offset: skipped ? 0 : offset,
      skipped,
    }
    if (valid && !skipped && (primary || !excluded.has(task.id)) && (primary || moved.has(root.id))) {
      const from = plannedFinish(task)!
      const patch = schedulePatch(task, from, addDaysToKey(from, offset), 'move')
      row.edit = { task, patch }
      moved.set(task.id, row.edit)
    }
    lines.push(row)
  }
  for (const task of scope) if (degree.get(task.id)! > 0) lines.push({ task, offset: 0, skipped: 'cycle' })
  const cycle = queue.length !== scope.length
  const edits = cycle ? [] : [...moved.values()]
  // Use the actual proposed dates, including unchanged predecessors outside the shift.
  // At a join, only the last finish controls the available gap. Never add up edges.
  if (valid && !cycle) {
    const tasks = new Map(all.map((task) => [task.id, task]))
    for (const line of lines) {
      const { task, edit, skipped } = line
      if (task.id === root.id || !task.startDate || (skipped && skipped !== 'buffer')) continue
      let before = '',
        after = ''
      for (const id of parentsOf(task)) {
        const parent = tasks.get(id)
        if (parent && !isTaskOpen(parent)) continue
        const finish = parent && plannedFinish(parent)
        if (!finish) {
          before = ''
          break
        }
        const update = moved.get(id)
        const next = update ? plannedFinish({ ...update.task, ...update.patch })! : finish
        if (finish > before) before = finish
        if (next > after) after = next
      }
      if (!before || before > task.startDate || after <= before) continue
      const oldGap = daysBetweenKeys(before, task.startDate)
      const newGap = daysBetweenKeys(after, edit?.patch.startDate ?? task.startDate)
      line.gapStart = before
      line.slackLeft = Math.max(0, newGap)
      line.slackUsed = Math.max(0, oldGap - line.slackLeft)
      line.shortfall = Math.max(0, -newGap)
    }
  }
  const warnings = scheduleConflicts(edits, all)
  const target = plannedFinish(root)
  return {
    lines,
    cycle,
    valid,
    edits,
    warnings,
    target: target && valid ? addDaysToKey(target, days) : undefined,
  }
}

export function scheduleScale(lines: ScheduleLine[]) {
  let start = '',
    end = ''
  for (const row of lines) {
    const last = plannedFinish(row.task)
    if (!last) continue
    const first = row.gapStart ?? row.task.startDate ?? last
    const target = row.edit ? plannedFinish({ ...row.task, ...row.edit.patch })! : last
    if (!start || first < start) start = first
    if (target > end) end = target
  }
  if (!start || !end || start > end) return
  const days = daysBetweenKeys(start, end) + 1
  return { start, end, days }
}
