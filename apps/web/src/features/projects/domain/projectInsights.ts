import type { TaskItem, ProjectPerson } from '../../../data/models/types'
import { isTaskInToday, isTaskOpen } from '../../tasks/domain/taskRules'
import { addDaysToKey } from '../../tasks/domain/taskRecurrence'

export const parentsOf = (task: TaskItem) => [
  ...new Set([...(task.dependencyTaskIds ?? []), ...(task.blockedByTaskIds ?? [])]),
]

// Traverse once per scenario, including existing cycles without revisiting a node.
export function downstream(tasks: TaskItem[], source: string) {
  const byParent = new Map<string, TaskItem[]>()
  for (const child of tasks)
    for (const parent of parentsOf(child)) {
      const children = byParent.get(parent) ?? []
      children.push(child)
      byParent.set(parent, children)
    }
  const seen = new Set([source])
  const chain: TaskItem[] = []
  const queue = [source]
  for (let i = 0; i < queue.length; i++)
    for (const child of byParent.get(queue[i]) ?? []) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
      queue.push(child.id)
      chain.push(child)
    }
  return chain
}

export function plannedFinish(task: TaskItem) {
  return task.status === 'waiting' ? undefined : task.endDate || task.dueDate
}

export function delayPreview(tasks: TaskItem[], root: TaskItem, days = 3) {
  const end = plannedFinish(root)
  const projected = end && addDaysToKey(end, days)
  return downstream(tasks.filter(isTaskOpen), root.id).map((task) => {
    const direct = parentsOf(task).includes(root.id)
    // No inferred durations. Only compare explicit predecessor finish and successor start.
    const reason = !direct
      ? 'indirect'
      : !projected || !task.startDate
        ? 'unknown'
        : task.startDate < end
          ? 'existing'
          : task.startDate < projected
            ? 'conflict'
            : 'buffer'
    return { task, reason }
  })
}

export function projectInsights(tasks: TaskItem[], all: TaskItem[], people: ProjectPerson[], now = Date.now()) {
  const open = tasks.filter(isTaskOpen)
  const byId = new Map(all.map((task) => [task.id, task]))
  const local = new Set(open.map((task) => task.id))
  const blocking = new Map<string, { task: TaskItem; count: number }>()
  const blocked: TaskItem[] = [],
    ready: TaskItem[] = []
  for (const task of open) {
    const pending = parentsOf(task).filter((id) => byId.get(id)?.status !== 'done')
    if (pending.length || task.isBlocked) blocked.push(task)
    else if ((task.status === 'todo' || task.status === 'doing') && isTaskInToday(task, now)) ready.push(task)
    for (const id of pending) {
      const parent = byId.get(id)
      if (!parent || !local.has(id)) continue
      blocking.set(id, { task: parent, count: (blocking.get(id)?.count ?? 0) + 1 })
    }
  }
  const members = people
    .map((person) => ({
      person,
      owns: open.filter((task) => task.ownerId === person.id),
      assists: open.filter((task) => task.ownerId !== person.id && task.collaboratorIds?.includes(person.id)),
    }))
    .sort((a, b) => b.owns.length - a.owns.length)
  const blockedIds = new Set(blocked.map((task) => task.id))
  const peopleIds = new Set(people.map((person) => person.id))
  const unassigned = open.filter((task) => !task.ownerId || !peopleIds.has(task.ownerId))
  return {
    open,
    ready,
    blocked,
    blockers: [...blocking.values()].sort(
      (a, b) => b.count - a.count || Number(blockedIds.has(a.task.id)) - Number(blockedIds.has(b.task.id)),
    ),
    members,
    unassigned,
  }
}
