import type { ProjectItem, TaskActivityLog, TaskItem } from '../../../data/models/types'
import { appIntlLocale } from '../../../shared/i18n/format'

export type TaskProgressPeriod = 'week' | 'month'
export type TaskProgressDetailMode = 'compact' | 'detailed'

export type TaskProgressRange = {
  startAt: number
  endAt: number
  label: string
}

export type TaskProgressSubtaskRecord = {
  id: string
  title: string
  completedAt?: number
  precise: boolean
}

export type ProgressRow = {
  id: string
  title: string
  subtasks: TaskProgressSubtaskRecord[]
}

export type TaskProgressTaskRecord = ProgressRow & {
  completedAt: number
  completionEvents: number
}

export type TaskProgressProjectSummary = {
  projectId?: string
  projectTitle: string
  projectColor: string
  progress: number
  completedTaskCount: number
  completionEventCount: number
  completedSubtaskCount: number
  preciseSubtaskCount: number
  fallbackSubtaskCount: number
  latestCompletedAt: number
  tasks: TaskProgressTaskRecord[]
  inProgress: ProgressRow[]
  supplemental: ProgressRow[]
}

export type TaskProgressTrendBuckets = {
  /** 7 evenly-partitioned buckets of completed-task counts across the range */
  tasks: number[]
  /** 7 evenly-partitioned buckets of completed-subtask counts across the range */
  subtasks: number[]
}

export type TaskProgressSummary = {
  period: TaskProgressPeriod
  mode: TaskProgressDetailMode
  range: TaskProgressRange
  previousRange: TaskProgressRange
  summaryLine: string
  reportText: string
  totals: {
    projectCount: number
    completedTaskCount: number
    completionEventCount: number
    completedSubtaskCount: number
  }
  previousTotals: {
    completedTaskCount: number
    completionEventCount: number
    completedSubtaskCount: number
  }
  delta: {
    completedTaskCount: number
    completionEventCount: number
    completedSubtaskCount: number
  }
  trend: TaskProgressTrendBuckets
  projects: TaskProgressProjectSummary[]
}

export const TASK_PROGRESS_TREND_BUCKETS = 7

type BuildTaskProgressSummaryInput = {
  tasks: readonly TaskItem[]
  projects: readonly ProjectItem[]
  now?: number
  anchorAt?: number
  period: TaskProgressPeriod
  mode?: TaskProgressDetailMode
}

const UNASSIGNED_PROJECT_TITLE = '未归属'
const UNASSIGNED_PROJECT_COLOR = '#8A8580'
const addDays = (value: number, days: number) => {
  const date = new Date(value)
  return date.setDate(date.getDate() + days)
}

export const isTaskDoneActivityLog = (log: Pick<TaskActivityLog, 'type' | 'message'>) => {
  if (log.type !== 'status') return false
  const message = log.message.trim()
  const normalized = message.toLowerCase()
  return normalized === 'status changed to done' || message === '状态变更为已完成'
}

export const isSubtaskDoneActivityLog = (log: TaskActivityLog) => {
  if (log.type !== 'subtask') return false
  return log.subtaskDone ?? (log.message.trim() === '子任务已完成')
}

const startOfLocalDay = (value: number) => {
  const date = new Date(value)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

const startOfLocalWeek = (value: number) => {
  const dayStart = startOfLocalDay(value)
  const date = new Date(dayStart)
  const day = date.getDay()
  const mondayOffset = (day + 6) % 7
  return addDays(dayStart, -mondayOffset)
}

const startOfLocalMonth = (value: number) => {
  const date = new Date(value)
  return new Date(date.getFullYear(), date.getMonth(), 1).getTime()
}

const addLocalMonths = (value: number, amount: number) => {
  const date = new Date(value)
  return new Date(date.getFullYear(), date.getMonth() + amount, 1).getTime()
}

const formatRangeLabel = (startAt: number, endAt: number, period: TaskProgressPeriod) => {
  const start = new Date(startAt)
  if (period === 'month') {
    return start.toLocaleDateString(appIntlLocale(), { year: 'numeric', month: 'long' })
  }
  const inclusiveEnd = new Date(endAt - 1)
  return `${start.toLocaleDateString(appIntlLocale(), { month: 'short', day: 'numeric' })} - ${inclusiveEnd.toLocaleDateString(appIntlLocale(), { month: 'short', day: 'numeric' })}`
}

export const getTaskProgressRange = (now: number, period: TaskProgressPeriod): TaskProgressRange => {
  const startAt = period === 'week' ? startOfLocalWeek(now) : startOfLocalMonth(now)
  const endAt = period === 'week' ? addDays(startAt, 7) : addLocalMonths(startAt, 1)
  return { startAt, endAt, label: formatRangeLabel(startAt, endAt, period) }
}

const getPreviousRange = (range: TaskProgressRange, period: TaskProgressPeriod): TaskProgressRange => {
  const startAt = period === 'week' ? addDays(range.startAt, -7) : addLocalMonths(range.startAt, -1)
  const endAt = range.startAt
  return { startAt, endAt, label: formatRangeLabel(startAt, endAt, period) }
}

const inRange = (value: number, range: TaskProgressRange) => value >= range.startAt && value < range.endAt

const fallbackTitle = (title: string | undefined, fallback: string) => {
  const trimmed = typeof title === 'string' ? title.trim() : ''
  return trimmed || fallback
}

// A later reopening changes the period it happens in, never a previous report.
// Logs are appended in edit order, including when timestamps tie.
export const completionInRange = (task: TaskItem, start: number, end: number) => {
  let last: TaskActivityLog | undefined
  let completionEvents = 0
  for (const log of task.activityLogs ?? []) {
    if (log.type !== 'status' || !(log.createdAt >= start && log.createdAt < end)) continue
    if (isTaskDoneActivityLog(log)) completionEvents++
    else if (!/^(status changed to|状态变更为)/i.test(log.message.trim())) continue
    if (!last || log.createdAt >= last.createdAt) last = log
  }
  return last && isTaskDoneActivityLog(last) ? { completedAt: last.createdAt, completionEvents } : undefined
}

const subtasksInRange = (task: TaskItem, range: TaskProgressRange, completed: boolean, now: number): TaskProgressSubtaskRecord[] => {
  const latest = new Map<string, TaskActivityLog>()
  const withHistory = new Set<string>()
  for (const log of task.activityLogs ?? []) {
    if (log.type !== 'subtask' || !log.subtaskId || !Number.isFinite(log.createdAt)) continue
    if (log.subtaskDone === undefined && !isSubtaskDoneActivityLog(log)) continue
    withHistory.add(log.subtaskId)
    if (!inRange(log.createdAt, range)) continue
    const previous = latest.get(log.subtaskId)
    if (!previous || log.createdAt >= previous.createdAt) latest.set(log.subtaskId, log)
  }
  // Legacy snapshots have no dates. Never move a dated subtask to its parent's closing week.
  const result: TaskProgressSubtaskRecord[] = []
  for (const [id, log] of latest) {
    if (!isSubtaskDoneActivityLog(log)) continue
    const item = task.subtasks.find(subtask => subtask.id === id)
    if (inRange(now, range) && item?.done === false) continue
    result.push({ id, title: fallbackTitle(log.subtaskTitle ?? item?.title, '未命名子任务'), completedAt: log.createdAt, precise: true })
  }
  result.sort((a, b) => (a.completedAt ?? 0) - (b.completedAt ?? 0))
  if (completed) {
    for (const { id, title, done } of task.subtasks) {
      if (done && !withHistory.has(id)) result.push({ id, title: fallbackTitle(title, '未命名子任务'), precise: false })
    }
  }
  return result
}

const wasClosedAtEnd = (task: TaskItem, range: TaskProgressRange, now: number) => {
  let last: TaskActivityLog | undefined
  for (const log of task.activityLogs ?? []) {
    if (log.type !== 'status' || !(log.createdAt < range.endAt) || !/^(status changed to|状态变更为)/i.test(log.message.trim())) continue
    if (!last || log.createdAt >= last.createdAt) last = log
  }
  if (last) return isTaskDoneActivityLog(last) || /^(status changed to dropped|状态变更为已放弃)$/i.test(last.message.trim())
  return inRange(now, range) && (task.status === 'done' || task.status === 'dropped')
}

const bucketizeByTime = (timestamps: readonly number[], range: TaskProgressRange): number[] => {
  const buckets = new Array<number>(TASK_PROGRESS_TREND_BUCKETS).fill(0)
  const span = range.endAt - range.startAt
  if (span <= 0) return buckets
  const weekly = range.endAt === addDays(range.startAt, 7)
  for (const value of timestamps) {
    const ratio = (value - range.startAt) / span
    if (ratio < 0 || ratio >= 1) continue
    const index = weekly
      ? (new Date(value).getDay() + 6) % 7
      : Math.min(TASK_PROGRESS_TREND_BUCKETS - 1, Math.floor(ratio * TASK_PROGRESS_TREND_BUCKETS))
    buckets[index] += 1
  }
  return buckets
}

const summarizeRange = (
  tasks: readonly TaskItem[],
  projects: readonly ProjectItem[],
  range: TaskProgressRange,
  now: number,
): Omit<TaskProgressSummary, 'period' | 'mode' | 'range' | 'previousRange' | 'previousTotals' | 'delta' | 'summaryLine' | 'reportText'> => {
  const projectById = new Map(projects.map((project) => [project.id, project]))
  const taskTimes: number[] = []
  const subtaskTimes: number[] = []
  const projectMap = new Map<string | undefined, TaskProgressProjectSummary>()
  for (const task of tasks) {
    const closed = completionInRange(task, range.startAt, range.endAt)
    const subtasks = subtasksInRange(task, range, !!closed, now)
    if (!closed && !subtasks.length) continue
    const row = { id: task.id, title: fallbackTitle(task.title, '未命名任务'), subtasks }
    const project = task.projectId ? projectById.get(task.projectId) : undefined
    const key = project?.id
    const current: TaskProgressProjectSummary =
      projectMap.get(key) ??
      ({
        projectId: project?.id,
        projectTitle: project ? fallbackTitle(project.title, '未命名项目') : UNASSIGNED_PROJECT_TITLE,
        projectColor: project?.color ?? UNASSIGNED_PROJECT_COLOR,
        progress: project?.progress ?? 0,
        completedTaskCount: 0,
        completionEventCount: 0,
        completedSubtaskCount: 0,
        preciseSubtaskCount: 0,
        fallbackSubtaskCount: 0,
        latestCompletedAt: 0,
        tasks: [],
        inProgress: [],
        supplemental: [],
      })

    if (closed) {
      current.tasks.push({ ...row, ...closed })
      current.completedTaskCount++
      current.completionEventCount += closed.completionEvents
      current.latestCompletedAt = Math.max(current.latestCompletedAt, closed.completedAt)
      taskTimes.push(closed.completedAt)
    } else if (wasClosedAtEnd(task, range, now)) {
      current.supplemental.push(row)
    } else {
      current.inProgress.push(row)
    }
    current.completedSubtaskCount += subtasks.length
    for (const item of subtasks) {
      if (item.completedAt === undefined) current.fallbackSubtaskCount++
      else {
        current.preciseSubtaskCount++
        current.latestCompletedAt = Math.max(current.latestCompletedAt, item.completedAt)
        subtaskTimes.push(item.completedAt)
      }
    }
    projectMap.set(key, current)
  }

  const projectsSummary = [...projectMap.values()]
    .map((project) => ({
      ...project,
      tasks: project.tasks.sort((left, right) => right.completedAt - left.completedAt),
    }))
    .sort((left, right) => {
      if (right.completedTaskCount !== left.completedTaskCount) return right.completedTaskCount - left.completedTaskCount
      if (right.completedSubtaskCount !== left.completedSubtaskCount) return right.completedSubtaskCount - left.completedSubtaskCount
      return right.latestCompletedAt - left.latestCompletedAt
    })

  return {
    totals: reportTotals(projectsSummary),
    trend: {
      tasks: bucketizeByTime(taskTimes, range),
      subtasks: bucketizeByTime(subtaskTimes, range),
    },
    projects: projectsSummary,
  }
}

const reportTotals = (projects: TaskProgressProjectSummary[]) => ({
  projectCount: projects.length,
  completedTaskCount: projects.reduce((sum, item) => sum + item.completedTaskCount, 0),
  completionEventCount: projects.reduce((sum, item) => sum + item.completionEventCount, 0),
  completedSubtaskCount: projects.reduce((sum, item) => sum + item.completedSubtaskCount, 0),
})

export const reportSummary = (projects: TaskProgressProjectSummary[], zh: boolean) => {
  const { projectCount, completedTaskCount, completedSubtaskCount } = reportTotals(projects)
  const open = projects.reduce((total, project) => total + project.inProgress.length, 0)
  const legacy = projects.reduce((total, project) => total + project.fallbackSubtaskCount, 0)
  const note = legacy ? (zh ? `（含 ${legacy} 个日期未知的旧记录）` : ` (including ${legacy} undated)`) : ''
  return zh
    ? `${projectCount} 个项目 · 推进中 ${open} 项 · 完成 ${completedTaskCount} 个任务、${completedSubtaskCount} 个子任务${note}`
    : `Projects: ${projectCount} · In progress: ${open} · Tasks completed: ${completedTaskCount} · Subtasks: ${completedSubtaskCount}${note}`
}

export const reportDate = (timestamp: number) => {
  const date = new Date(timestamp)
  return `${date.getMonth() + 1}/${date.getDate()}`
}

export const buildReportText = (
  { period, range, projects }: Pick<TaskProgressSummary, 'period' | 'range' | 'projects'>,
  zh = true,
) => {
  const label = period === 'week' ? (zh ? '周报' : 'Weekly report') : (zh ? '月报' : 'Monthly report')
  const date = (at: number) => `${new Date(at).getFullYear()}/${reportDate(at)}`
  const lines = [`${label} · ${date(range.startAt)} – ${date(range.endAt - 1)}`, reportSummary(projects, zh)]
  for (const project of projects) {
    const title = !zh && !project.projectId ? 'Unassigned' : project.projectTitle
    lines.push('', zh
      ? `${title}：完成 ${project.completedTaskCount} 个任务，${project.completedSubtaskCount} 个子任务`
      : `${title} · Tasks completed: ${project.completedTaskCount} · Subtasks: ${project.completedSubtaskCount}`)
    const children = (row: ProgressRow) => {
      for (const item of row.subtasks) {
        const when = item.completedAt === undefined ? (zh ? '旧记录，日期未知' : 'Undated') : reportDate(item.completedAt)
        lines.push(`  ✓ ${item.title} · ${when}`)
      }
    }
    for (const row of project.inProgress) {
      lines.push(`○ ${row.title} · ${zh ? '推进中' : 'In progress'}`)
      children(row)
    }
    for (const row of project.supplemental) {
      lines.push(`${row.title} · ${zh ? '补记子任务' : 'Additional subtasks'}`)
      children(row)
    }
    for (const row of project.tasks) {
      lines.push(`✓ ${row.title} · ${reportDate(row.completedAt)}`)
      children(row)
    }
  }
  return lines.join('\n')
}

export const buildTaskProgressSummary = ({
  tasks,
  projects,
  now = Date.now(),
  anchorAt,
  period,
  mode = 'compact',
}: BuildTaskProgressSummaryInput): TaskProgressSummary => {
  const range = getTaskProgressRange(anchorAt ?? now, period)
  const previousRange = getPreviousRange(range, period)
  const current = summarizeRange(tasks, projects, range, now)
  const previous = summarizeRange(tasks, projects, previousRange, now)
  const base = {
    period,
    mode,
    range,
    previousRange,
    totals: current.totals,
    previousTotals: {
      completedTaskCount: previous.totals.completedTaskCount,
      completionEventCount: previous.totals.completionEventCount,
      completedSubtaskCount: previous.totals.completedSubtaskCount,
    },
    delta: {
      completedTaskCount: current.totals.completedTaskCount - previous.totals.completedTaskCount,
      completionEventCount: current.totals.completionEventCount - previous.totals.completionEventCount,
      completedSubtaskCount: current.totals.completedSubtaskCount - previous.totals.completedSubtaskCount,
    },
    trend: current.trend,
    projects: current.projects,
  }

  return {
    ...base,
    summaryLine: reportSummary(current.projects, true),
    reportText: buildReportText(base),
  }
}
