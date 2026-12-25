import { addDaysToKey } from '../../tasks/domain/taskRecurrence'
import { useMemo, useState } from 'react'
import type { TaskItem, ProjectPerson } from '../../../data/models/types'
import { tasksRepo } from '../../../data/repositories/tasksRepo'
import { useI18n } from '../../../shared/i18n/useI18n'
import Dialog from '../../../shared/ui/Dialog'
import { useAuthGate } from '../../auth/AuthGateContext'
import { emitTasksChanged } from '../../tasks/taskSync'
import ProjectReschedule from './ProjectReschedule'
import { projectInsights, delayPreview, downstream, parentsOf, plannedFinish } from '../domain/projectInsights'
import '../../tasks/components/taskOperations.css'
import './projectInsights.css'

type Props = { tasks: TaskItem[]; external: TaskItem[]; people: ProjectPerson[]; open: (task: TaskItem) => void }
function Links({
  task,
  tasks,
  people,
  close,
}: Pick<Props, 'tasks' | 'people'> & { task: TaskItem; close: () => void }) {
  const { language } = useI18n()
  const zh = language === 'zh'
  const [owner, setOwner] = useState(task.ownerId || '')
  const [deps, setDeps] = useState(new Set(parentsOf(task)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const invalid = useMemo(
    () => new Set([task.id, ...downstream(tasks, task.id).map((item) => item.id)]),
    [task.id, tasks],
  )
  const save = async () => {
    if (busy) return
    setBusy(true)
    try {
      const latest = await tasksRepo.list()
      const linked = downstream(latest, task.id)
      if (linked.some((item) => deps.has(item.id)) || deps.has(task.id)) throw Error('Cyclic dependency')
      await tasksRepo.updateFields(
        task.id,
        {
          ownerId: owner || undefined,
          dependencyTaskIds: [...deps].filter(
            (id) => task.dependencyTaskIds?.includes(id) || !task.blockedByTaskIds?.includes(id),
          ),
          blockedByTaskIds: task.blockedByTaskIds?.filter((id) => deps.has(id)),
        },
        task.updatedAt,
      )
      close()
      emitTasksChanged('project:dependencies')
    } catch {
      setError(true)
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      title={task.title}
      onClose={() => {
        if (!busy) close()
      }}
    >
      <div className="task-ops">
        <label>
          {zh ? '负责人' : 'Owner'}
          <select value={owner} disabled={busy} onChange={(e) => setOwner(e.target.value)}>
            <option value="">{zh ? '未分配' : 'Unassigned'}</option>
            {owner && !people.some((person) => person.id === owner) && (
              <option value={owner}>{zh ? '原负责人' : 'Previous owner'}</option>
            )}
            {people.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </select>
        </label>
        <strong>{zh ? '需要先完成' : 'Depends on'}</strong>
        <div className="task-ops__rows">
          {[...new Set(parentsOf(task))]
            .filter((id) => !tasks.some((row) => row.id === id))
            .map((id) => (
              <label key={id}>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={deps.has(id)}
                  onChange={(e) => {
                    const next = new Set(deps)
                    if (e.target.checked) next.add(id)
                    else next.delete(id)
                    setDeps(next)
                  }}
                />
                {zh ? '已失效的前置任务' : 'Missing prerequisite'} · {id.slice(-6)}
              </label>
            ))}
          {tasks
            .filter(
              (row) =>
                row.id !== task.id && (row.projectId === task.projectId || parentsOf(task).includes(row.id)),
            )
            .map((row) => (
              <label key={row.id}>
                <input
                  type="checkbox"
                  checked={deps.has(row.id)}
                  disabled={busy || (invalid.has(row.id) && !deps.has(row.id))}
                  onChange={(e) => {
                    const next = new Set(deps)
                    if (e.target.checked) next.add(row.id)
                    else next.delete(row.id)
                    setDeps(next)
                  }}
                />{' '}
                {row.title}
                {invalid.has(row.id) && <small>{zh ? '存在反向依赖' : 'Would create a cycle'}</small>}
              </label>
            ))}
        </div>
        {error && (
          <p role="alert">{zh ? '请检查循环依赖或刷新后再试。' : 'Check for cycles or refresh and retry.'}</p>
        )}
        <div className="task-ops__actions">
          <button className="is-primary" disabled={busy} onClick={() => void save()}>
            {busy ? '…' : zh ? '保存' : 'Save'}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

export default function ProjectInsights({ tasks, external, people, open }: Props) {
  const { language } = useI18n()
  const zh = language === 'zh'
  const { requireAuth } = useAuthGate()
  const [editing, setEditing] = useState<TaskItem>()
  const [preview, setPreview] = useState<{ root: TaskItem; all: TaskItem[] }>()
  const [source, setSource] = useState('')
  const all = useMemo(() => [...tasks, ...external], [tasks, external])
  const data = useMemo(() => projectInsights(tasks, all, people), [tasks, all, people])
  const selected = data.open.find((task) => task.id === source) ?? data.blockers[0]?.task ?? data.open[0]
  if (!selected) return null
  const consequences = delayPreview(tasks, selected)
  const finish = plannedFinish(selected)
  const labels: Record<string, string> = zh
    ? {
        indirect: '间接依赖，需复核',
        unknown: '日期不足，待排期',
        existing: '已有时间冲突',
        conflict: '预计影响开始日',
        buffer: '开始日前仍有余量',
      }
    : {
        indirect: 'Indirect dependency',
        unknown: 'Missing dates',
        existing: 'Already overlaps',
        conflict: 'Start at risk',
        buffer: 'Start can hold',
      }
  const row = (task: TaskItem, detail?: string) => (
    <li key={task.id}>
      <button type="button" onClick={() => open(task)}>
        {task.title}
      </button>
      {detail && <small>{detail}</small>}
    </li>
  )
  return (
    <article className="pd-activity project-insights">
      <h3 className="pd-activity__heading">{zh ? '哪些事能推进？' : 'What can move forward?'}</h3>
      <details>
        <summary>
          {zh ? '今天可开始' : 'Ready today'} · {data.ready.length}
          {data.ready[0] ? ' · ' + data.ready[0].title : ''}
        </summary>
        <ul>{data.ready.map((task) => row(task))}</ul>
      </details>
      <details>
        <summary>
          {zh ? '受阻' : 'Blocked'} · {data.blocked.length}
          {data.blockers[0] &&
            ' · ' +
              data.blockers[0].task.title +
              (zh ? ' 影响 ' : ' blocks ') +
              data.blockers[0].count +
              (zh ? ' 项' : '')}
        </summary>
        <ul>
          {data.blocked.map((task) =>
            row(
              task,
              [
                ...(task.isBlocked ? [zh ? '手动标记' : 'Manual block'] : []),
                ...parentsOf(task)
                  .map((id) => all.find((item) => item.id === id))
                  .filter((t) => t?.status !== 'done')
                  .map((item) =>
                    item
                      ? zh
                        ? '需先完成「' + item.title + '」'
                        : 'After ' + item.title
                      : zh
                        ? '前置任务缺失'
                        : 'Missing prerequisite',
                  ),
              ].join(' · '),
            ),
          )}
        </ul>
      </details>
      <details>
        <summary>
          {zh ? '负责人' : 'Owners'} ·{' '}
          {data.members[0]?.owns.length
            ? data.members[0].person.name + ' (' + data.members[0].owns.length + ') · '
            : ''}
          {zh ? '未分配' : 'Unassigned'} {data.unassigned.length}
        </summary>
        {data.members.map(({ person, owns, assists }) => (
          <details key={person.id}>
            <summary>
              {person.name} · {zh ? '负责' : 'Owns'} {owns.length} · {zh ? '协作' : 'Assists'} {assists.length}
            </summary>
            <ul>
              {owns.map((task) => row(task))}
              {assists.map((task) => row(task, zh ? '协作' : 'Assists'))}
            </ul>
          </details>
        ))}
        <ul>{data.unassigned.map((task) => row(task, zh ? '未分配' : 'Unassigned'))}</ul>
      </details>
      <div className="pd-impact">
        <label>
          {zh ? '如果这项任务延期 3 天' : 'If this task slips by 3 days'}
          <select value={selected.id} onChange={(e) => setSource(e.target.value)}>
            {data.open.map((task) => (
              <option key={task.id} value={task.id}>
                {task.title}
              </option>
            ))}
          </select>
        </label>
        {finish && (
          <small className="pd-impact-date">
            {finish} → {addDaysToKey(finish, 3)}
          </small>
        )}
        {finish && !selected.recurrence ? (
          <button
            className="task-inline-action pd-plan-trigger"
            type="button"
            onClick={() => requireAuth(() => setPreview({ root: selected, all }))}
          >
            {zh ? '预览联动改期' : 'Preview linked dates'}
          </button>
        ) : (
          <small>
            {selected.recurrence
              ? zh
                ? '重复任务需单独调整'
                : 'Edit recurring tasks separately'
              : selected.status === 'waiting'
                ? zh
                  ? '等待日期仅用于跟进'
                  : 'Waiting dates are for follow-up'
                : zh
                  ? '先设置结束日或截止日'
                  : 'Set a finish or due date first'}
          </small>
        )}
        <button type="button" className="task-inline-action" onClick={() => open(selected)}>
          {zh ? '打开任务' : 'Open task'}
        </button>
        <button
          type="button"
          className="task-inline-action"
          onClick={() => requireAuth(() => setEditing(selected))}
        >
          {zh ? '负责人和前置任务' : 'Owner & dependencies'}
        </button>
      </div>
      {consequences.length ? (
        <ul>
          {consequences.map(({ task, reason }) =>
            row(task, [labels[reason], reason !== 'indirect' && task.startDate].filter(Boolean).join(' · ')),
          )}
        </ul>
      ) : (
        <small>
          {zh ? '项目内没有依赖此项的未完成任务。' : 'No open tasks depend on this within the project.'}
        </small>
      )}
      {preview && <ProjectReschedule {...preview} close={() => setPreview(undefined)} />}
      {editing && <Links tasks={all} task={editing} people={people} close={() => setEditing(undefined)} />}
    </article>
  )
}
