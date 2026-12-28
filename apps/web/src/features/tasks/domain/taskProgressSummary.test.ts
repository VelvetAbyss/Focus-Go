import { describe, expect, it } from 'vitest'
import type { ProjectItem, TaskItem } from '../../../data/models/types'
import { buildTaskProgressSummary, getTaskProgressRange } from './taskProgressSummary'

const createTask = (overrides: Partial<TaskItem> = {}): TaskItem => ({
  id: overrides.id ?? 'task-1',
  title: overrides.title ?? 'Task',
  description: '',
  pinned: false,
  isToday: false,
  status: overrides.status ?? 'todo',
  priority: overrides.priority ?? null,
  projectId: overrides.projectId,
  tags: [],
  subtasks: overrides.subtasks ?? [],
  taskNoteBlocks: [],
  taskNoteContentMd: '',
  taskNoteContentJson: null,
  activityLogs: overrides.activityLogs ?? [],
  createdAt: overrides.createdAt ?? Date.parse('2026-05-01T08:00:00'),
  updatedAt: overrides.updatedAt ?? overrides.createdAt ?? Date.parse('2026-05-01T08:00:00'),
})

const createProject = (overrides: Partial<ProjectItem> = {}): ProjectItem => ({
  id: overrides.id ?? 'project-1',
  title: overrides.title ?? 'Project',
  description: '',
  goal: '',
  status: overrides.status ?? 'active',
  priority: overrides.priority ?? 'medium',
  color: overrides.color ?? '#6B8C7A',
  health: overrides.health ?? 'on-track',
  progress: overrides.progress ?? 50,
  nextAction: '',
  riskSummary: '',
  createdAt: overrides.createdAt ?? Date.parse('2026-05-01T08:00:00'),
  updatedAt: overrides.updatedAt ?? Date.parse('2026-05-01T08:00:00'),
})

describe('task progress summary', () => {
  it('builds current natural week and month ranges from local time', () => {
    const now = new Date(2026, 4, 13, 12).getTime()

    const week = getTaskProgressRange(now, 'week')
    const month = getTaskProgressRange(now, 'month')

    expect(new Date(week.startAt).getDay()).toBe(1)
    expect(new Date(week.startAt).getDate()).toBe(11)
    expect(new Date(month.startAt).getDate()).toBe(1)
    expect(new Date(month.startAt).getMonth()).toBe(4)
  })

  it('groups completed tasks by project and puts orphan tasks under unassigned', () => {
    const now = new Date(2026, 4, 13, 12).getTime()
    const projects = [createProject({ id: 'project-1', title: 'Launch' })]
    const tasks = [
      createTask({
        id: 'task-project',
        title: 'Ship onboarding',
        projectId: 'project-1',
        activityLogs: [{ id: 'a', type: 'status', message: '状态变更为已完成', createdAt: new Date(2026, 4, 12, 9).getTime() }],
      }),
      createTask({
        id: 'task-orphan',
        title: 'Send report',
        activityLogs: [{ id: 'b', type: 'status', message: 'Status changed to Done', createdAt: new Date(2026, 4, 13, 9).getTime() }],
      }),
    ]

    const summary = buildTaskProgressSummary({ tasks, projects, now, period: 'week' })

    expect(summary.totals.projectCount).toBe(2)
    expect(summary.projects.map((project) => project.projectTitle)).toEqual(expect.arrayContaining(['Launch', '未归属']))
  })

  it('can summarize a historical range anchored before now', () => {
    const now = new Date(2026, 5, 1, 12).getTime()
    const anchorAt = new Date(2026, 4, 13, 12).getTime()
    const tasks = [
      createTask({
        id: 'task-may',
        title: 'May completion',
        activityLogs: [{ id: 'a', type: 'status', message: 'Status changed to Done', createdAt: new Date(2026, 4, 12, 9).getTime() }],
      }),
      createTask({
        id: 'task-june',
        title: 'June completion',
        activityLogs: [{ id: 'b', type: 'status', message: 'Status changed to Done', createdAt: new Date(2026, 5, 1, 9).getTime() }],
      }),
    ]

    const summary = buildTaskProgressSummary({ tasks, projects: [], now, anchorAt, period: 'week' })

    expect(summary.range.label).toContain('May')
    expect(summary.totals.completedTaskCount).toBe(1)
    expect(summary.projects[0]?.tasks[0]?.title).toBe('May completion')
  })

  it('dedupes repeated task completions for report rows while retaining event counts', () => {
    const now = new Date(2026, 4, 13, 12).getTime()
    const tasks = [
      createTask({
        id: 'task-repeat',
        title: 'Repeatable',
        activityLogs: [
          { id: 'a', type: 'status', message: 'Status changed to Done', createdAt: new Date(2026, 4, 11, 9).getTime() },
          { id: 'b', type: 'status', message: '状态变更为进行中', createdAt: new Date(2026, 4, 12, 9).getTime() },
          { id: 'c', type: 'status', message: '状态变更为已完成', createdAt: new Date(2026, 4, 13, 9).getTime() },
        ],
      }),
    ]

    const summary = buildTaskProgressSummary({ tasks, projects: [], now, period: 'week' })

    expect(summary.totals.completedTaskCount).toBe(1)
    expect(summary.totals.completionEventCount).toBe(2)
    expect(summary.projects[0]?.tasks).toHaveLength(1)
    expect(summary.projects[0]?.tasks[0]?.completionEvents).toBe(2)
  })

  it('uses precise subtask activity logs for detailed progress', () => {
    const now = new Date(2026, 4, 13, 12).getTime()
    const tasks = [
      createTask({
        id: 'task-1',
        title: 'Build widget',
        subtasks: [
          { id: 'sub-1', title: 'Model', done: true },
          { id: 'sub-2', title: 'UI', done: false },
        ],
        activityLogs: [
          { id: 'a', type: 'status', message: '状态变更为已完成', createdAt: new Date(2026, 4, 13, 10).getTime() },
          {
            id: 's1',
            type: 'subtask',
            message: '子任务已完成',
            subtaskId: 'sub-1',
            subtaskTitle: 'Model',
            subtaskDone: true,
            createdAt: new Date(2026, 4, 13, 9).getTime(),
          },
        ],
      }),
    ]

    const summary = buildTaskProgressSummary({ tasks, projects: [], now, period: 'week', mode: 'detailed' })

    expect(summary.totals.completedSubtaskCount).toBe(1)
    expect(summary.projects[0]?.preciseSubtaskCount).toBe(1)
    expect(summary.projects[0]?.fallbackSubtaskCount).toBe(0)
    expect(summary.projects[0]?.tasks[0]?.subtasks[0]).toMatchObject({ id: 'sub-1', precise: true })
    expect(summary.reportText).toContain('未归属：完成 1 个任务')
  })

  it('falls back to current done subtasks for old completed tasks without precise subtask logs', () => {
    const now = new Date(2026, 4, 13, 12).getTime()
    const tasks = [
      createTask({
        id: 'task-old',
        title: 'Legacy completion',
        subtasks: [
          { id: 'sub-1', title: 'Existing done', done: true },
          { id: 'sub-2', title: 'Pending', done: false },
        ],
        activityLogs: [{ id: 'a', type: 'status', message: 'Status changed to Done', createdAt: new Date(2026, 4, 12, 9).getTime() }],
      }),
    ]

    const summary = buildTaskProgressSummary({ tasks, projects: [], now, period: 'week', mode: 'detailed' })

    expect(summary.totals.completedSubtaskCount).toBe(1)
    expect(summary.projects[0]?.preciseSubtaskCount).toBe(0)
    expect(summary.projects[0]?.fallbackSubtaskCount).toBe(1)
    expect(summary.projects[0]?.tasks[0]?.subtasks[0]).toMatchObject({ id: 'sub-1', precise: false })
  })
})

describe('subtask progress independent of parent close date', () => {
  const at = (day: number) => new Date(2026, 11, day, 10).getTime()
  const checked = (title: string, day: number, done = true) => ({
    id: title + day, type: 'subtask' as const, subtaskId: title, subtaskTitle: title,
    message: '子任务已完成', subtaskDone: done, createdAt: at(day),
  })
  const closed = { type: 'status' as const, id: 'end', message: '状态变更为已完成', createdAt: at(28) }
  const report = (task: TaskItem, day: number, period: 'week' | 'month' = 'week') =>
    buildTaskProgressSummary({ projects: [], tasks: [task], period, anchorAt: at(day), now: at(37) })

  it('keeps the steps in the earlier week and counts only the parent next week', () => {
    const subtasks = ['打样', '核价', '寄样'].map(title => ({ id: title, title, done: true }))
    const task = createTask({ title: '新品评审', status: 'done', subtasks,
      activityLogs: [...subtasks.map((item, index) => checked(item.title, 23 + index)), closed] })
    const first = report(task, 23)
    expect(first.totals).toMatchObject({ projectCount: 1, completedTaskCount: 0, completedSubtaskCount: 3 })
    expect(first.trend.tasks.every(n => !n)).toBe(true)
    expect(first.trend.subtasks).toEqual([0, 0, 1, 1, 1, 0, 0])
    expect(first.reportText).toContain('新品评审 · 推进中')
    expect(first.reportText).toContain('核价 · 12/24')
    expect(report(task, 29).totals).toMatchObject({ completedTaskCount: 1, completedSubtaskCount: 0 })
    expect(report(task, 29).reportText).not.toContain('核价')
    expect(report(task, 29, 'month').totals).toMatchObject({ completedTaskCount: 1, completedSubtaskCount: 3 })
  })

  it('withdraws same-period undo, retains earlier periods and uses the last recheck', () => {
    const task = createTask({ activityLogs: [checked('A', 23), checked('A', 23, false)] })
    expect(report(task, 23).totals.projectCount).toBe(0)
    task.activityLogs.push(checked('A', 24), checked('A', 25), checked('A', 32, false))
    expect(report(task, 23).projects[0].inProgress[0].subtasks).toMatchObject([{ completedAt: at(25) }])
    expect(report(task, 32, 'month').totals.projectCount).toBe(0)
    task.activityLogs.push(checked('A', 33))
    expect(report(task, 33, 'month').totals.completedSubtaskCount).toBe(1)
  })

  it('does not reopen closed work when another subtask is checked and does not redate undated work', () => {
    const task = createTask({ activityLogs: [closed, checked('B', 36)],
      subtasks: [{ id: 'A', title: 'A', done: true }, { id: 'B', title: 'B', done: true }] })
    expect(report(task, 29).projects[0].fallbackSubtaskCount).toBe(1)
    expect(report(task, 29).reportText).toContain('日期未知')
    expect(report(task, 36).projects[0].inProgress).toEqual([])
    expect(report(task, 36).projects[0].supplemental).toHaveLength(1)
  })
})
