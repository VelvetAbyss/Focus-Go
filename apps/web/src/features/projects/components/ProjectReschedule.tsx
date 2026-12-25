import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CalendarDays, CheckCircle2 } from 'lucide-react'
import { ROUTES } from '../../../app/routes/routes'
import type { TaskItem } from '../../../data/models/types'
import { saveProjectSchedule } from '../../../data/repositories/projectScheduleRepo'
import { useI18n } from '../../../shared/i18n/useI18n'
import Dialog from '../../../shared/ui/Dialog'
import { useToast } from '../../../shared/ui/toast/toast'
import { emitTasksChanged } from '../../tasks/taskSync'
import { addDaysToKey, toRecurrenceDateKey } from '../../tasks/domain/taskRecurrence'
import type { Edit } from '../../tasks/domain/taskSchedule'
import {
  planProjectShift,
  scheduleScale,
  type RescheduleMode,
  type ScheduleSkip,
} from '../domain/projectReschedule'
import { ScheduleTrack } from './ScheduleTrack'
import './projectReschedule.css'

function scheduleText(task: TaskItem, zh: boolean) {
  const end = task.endDate || task.dueDate
  const dates = [...new Set([task.startDate, end].filter(Boolean))].join(' – ')
  const due = task.dueDate && task.dueDate !== end ? (zh ? '截止 ' : 'Due ') + task.dueDate : ''
  return [dates, due].filter(Boolean).join(' · ') || (zh ? '无日期' : 'No date')
}

function reminder(task: TaskItem) {
  const time = task.reminderSnoozedUntil ?? task.reminderAt
  if (!time) return ''
  const date = new Date(time)
  return toRecurrenceDateKey(date) + ' ' + date.toTimeString().slice(0, 5)
}

type Props = { root: TaskItem; all: TaskItem[]; close: () => void }

export default function ProjectReschedule({ root, all, close }: Props) {
  const { language, t } = useI18n()
  const zh = language === 'zh'
  const toast = useToast()
  const [days, setDays] = useState('3')
  const [mode, setMode] = useState<RescheduleMode>('minimum')
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set())
  const [reverse, setReverse] = useState<Edit[]>()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState(false)
  const lock = useRef(false)
  const plan = useMemo(
    () => planProjectShift(all, root, Number(days), mode, excluded),
    [all, days, excluded, mode, root],
  )
  const scale = useMemo(
    () => (plan.valid && !plan.cycle && plan.edits.length ? scheduleScale(plan.lines) : undefined),
    [plan],
  )
  const reasons: Record<ScheduleSkip, string> = zh
    ? {
        waiting: '等待中的日期用于跟进，保持不变',
        recurrence: '重复任务，单独调整',
        undated: '缺少结束日或截止日',
        unknown: '无开始日，无法判断延误',
        buffer: '无需改期',
        existing: '原计划已冲突，请单独核对',
        cycle: '依赖成环',
      }
    : {
        waiting: 'Waiting date is for follow-up',
        recurrence: 'Repeating task, edit separately',
        undated: 'No finish or due date',
        unknown: 'Missing start date',
        buffer: 'No shift needed',
        existing: 'Existing conflict, check separately',
        cycle: 'Cyclic dependency',
      }
  const record = async (undo: boolean) => {
    if (lock.current || !plan.edits.length || (undo && !reverse)) return
    lock.current = true
    setBusy(true)
    try {
      const saved = await saveProjectSchedule(undo ? reverse! : plan.edits, undo ? undefined : all)
      emitTasksChanged(undo ? 'project:undo-delay' : 'project:delay')
      if (undo) {
        close()
        toast.push({ message: zh ? '已撤销整组改期' : 'Schedule restored' })
      } else setReverse(saved)
    } catch {
      setFailure(true)
      emitTasksChanged('project:refresh-schedule')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  function dismiss() {
    if (lock.current) return
    if (reverse && !failure) {
      toast.push({
        message: zh
          ? '日历已更新 ' + reverse.length + ' 项'
          : 'Rescheduled ' + reverse.length + (reverse.length === 1 ? ' task' : ' tasks'),
        durationMs: 10000,
        actionLabel: t('tasks.undo'),
        onAction: async () => {
          try {
            await saveProjectSchedule(reverse)
            emitTasksChanged('project:undo-delay')
          } catch {
            toast.push({
              variant: 'error',
              message: zh ? '日程已变化，未撤销任何任务。' : 'Schedule changed. Nothing was undone.',
            })
          }
        },
      })
    }
    close()
  }
  const error = failure && (
    <p role="alert" className="pd-plan-alert">
      {reverse
        ? zh
          ? '撤销失败，所有任务保持现状。请刷新核对。'
          : 'Could not undo. Nothing was changed. Refresh and check.'
        : zh
          ? '日程已变更或写入失败，整组都未改动。请关闭后重新预览。'
          : 'Schedule changed or save failed. No tasks were moved. Reopen the preview.'}
    </p>
  )
  return (
    <Dialog
      open
      title={
        reverse ? (zh ? '日历已更新' : 'Calendar updated') : zh ? '预览联动改期' : 'Preview linked dates'
      }
      onClose={dismiss}
      panelClassName="pd-plan-panel"
    >
      <section className="pd-plan">
        {reverse ? (
          <>
            <div className="pd-plan-result" role="status">
              <CheckCircle2 size={22} />
              <strong>
                {zh
                  ? '已调整 ' + reverse.length + ' 项任务'
                  : 'Rescheduled ' + reverse.length + (reverse.length === 1 ? ' task' : ' tasks')}
              </strong>
            </div>
            <div className="pd-plan-list">
              {reverse.map(({ task }) => (
                <div key={task.id} className="pd-plan-row">
                  <strong>{task.title}</strong>
                  <span>{scheduleText(task, zh)}</span>
                </div>
              ))}
            </div>
            {error}
            <div className="pd-plan-controls">
              <button disabled={busy} onClick={dismiss}>
                {zh ? '返回项目' : 'Back to project'}
              </button>
              <button disabled={busy || failure} onClick={() => void record(true)}>
                {zh ? '整组撤销' : 'Undo all'}
              </button>
              {!busy && (
                <Link
                  className="pd-plan-submit"
                  to={ROUTES.CALENDAR + '?date=' + plan.target}
                  onClick={dismiss}
                >
                  <CalendarDays size={15} />
                  {zh ? '去日历查看' : 'View calendar'}
                </Link>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="pd-plan-inputs">
              <label>
                {zh ? '顺延' : 'Delay'}
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={days}
                  disabled={busy || failure}
                  onChange={(event) => setDays(event.target.value)}
                />
                {zh ? '个自然日' : 'calendar days'}
              </label>
              <select
                aria-label={zh ? '改期方式' : 'Shift method'}
                value={mode}
                disabled={busy || failure}
                onChange={(e) => setMode(e.target.value as RescheduleMode)}
              >
                <option value="minimum">{zh ? '只补不足的天数' : 'Use available slack'}</option>
                <option value="together">{zh ? '勾选项一起平移' : 'Shift selected equally'}</option>
              </select>
            </div>
            <p className="pd-plan-intro">
              {zh
                ? '主任务整体后移，保留工期和提醒时刻。'
                : 'Move the full task, preserving duration and local reminder time. '}
              {mode === 'minimum'
                ? zh
                  ? '后续任务先用掉空余时间，允许同日衔接。'
                  : 'Successors may start on the same day a predecessor ends.'
                : zh
                  ? '勾选的后续任务按相同天数移动。'
                  : 'Move checked successors by the same number of days.'}
            </p>
            {!plan.valid ? (
              <p role="alert">{zh ? '请输入 1 至 365 的整数。' : 'Enter a whole number from 1 to 365.'}</p>
            ) : plan.cycle ? (
              <p role="alert">
                {zh
                  ? '前置任务存在循环依赖，请先调整关联。'
                  : 'Resolve cyclic dependencies before rescheduling.'}
              </p>
            ) : (
              <div className="pd-plan-list" aria-label={zh ? '日期变更' : 'Date changes'}>
                {scale && (
                  <div className="pd-plan-scale" aria-hidden="true">
                    {scale.days <= 10 ? (
                      Array.from({ length: scale.days }, (_, i) => {
                        const key = addDaysToKey(scale.start, i)
                        return (
                          <span className="pd-plan-day" key={key}>
                            {!i || key.endsWith('-01') ? key.slice(5).replace('-', '/') : key.slice(-2)}
                          </span>
                        )
                      })
                    ) : (
                      <>
                        <span>{scale.start}</span>
                        <span>{scale.end}</span>
                      </>
                    )}
                  </div>
                )}
                {plan.lines.map((line, index) => {
                  const { task, edit, offset, skipped, slackUsed, slackLeft, shortfall } = line
                  const primary = task.id === root.id
                  const changed = edit && { ...task, ...edit.patch }
                  const warning = plan.warnings.get(task.id)
                  const alerts =
                    warning &&
                    [
                      warning.dependencies.length > 0 &&
                        (zh ? '前后日期仍冲突 · ' : 'Dates still overlap · ') +
                          warning.dependencies.join('、'),
                      warning.reminders.length > 0 &&
                        (zh ? '提醒时间相同 · ' : 'Same reminder time · ') + warning.reminders.join('、'),
                    ].filter(Boolean)
                  return (
                    <div
                      key={task.id}
                      data-plan-task={task.id}
                      className={'pd-plan-row' + (changed ? ' is-changing' : '')}
                    >
                      <label>
                        <input
                          type="checkbox"
                          aria-label={task.title}
                          checked={!!edit}
                          disabled={busy || failure || primary || !!skipped}
                          onChange={() => {
                            const next = new Set(excluded)
                            if (!next.delete(task.id)) next.add(task.id)
                            setExcluded(next)
                          }}
                        />
                        <strong>{task.title}</strong>
                        <span>
                          {!!slackUsed &&
                            (zh ? '用掉 ' + slackUsed + ' 天余量 · ' : slackUsed + 'd slack used · ')}
                          {primary
                            ? zh
                              ? '主任务'
                              : 'Source'
                            : skipped
                              ? skipped === 'buffer' && slackLeft === undefined
                                ? zh
                                  ? '日期不变'
                                  : 'Unchanged'
                                : reasons[skipped]
                              : !edit
                                ? zh
                                  ? '未勾选，保持原日期'
                                  : 'Unchecked, unchanged'
                                : null}
                          {changed && (
                            <b>
                              {' '}
                              +{offset}
                              {zh ? ' 天' : 'd'}
                            </b>
                          )}
                        </span>
                      </label>
                      <div className="pd-plan-dates">
                        <span>{scheduleText(task, zh)}</span>
                        {changed && (
                          <>
                            <ArrowRight size={13} />
                            <strong>{scheduleText(changed, zh)}</strong>
                          </>
                        )}
                      </div>
                      {scale && <ScheduleTrack line={line} scale={scale} index={index} />}
                      {shortfall ? (
                        <small className="pd-plan-alert">
                          {zh ? '仍差 ' + shortfall + ' 天' : shortfall + 'd short'}
                        </small>
                      ) : (
                        !!slackLeft &&
                        !!slackUsed && (
                          <small>{zh ? '还剩 ' + slackLeft + ' 天余量' : slackLeft + 'd slack left'}</small>
                        )
                      )}
                      {changed && task.reminderAt && (
                        <small>
                          {zh ? '提醒 ' : 'Reminder '}
                          {reminder(task)} → {reminder(changed)}
                        </small>
                      )}
                      {alerts?.map((message, i) => (
                        <small key={i} className="pd-plan-alert">
                          {message}
                        </small>
                      ))}
                    </div>
                  )
                })}
              </div>
            )}
            {error}
            <div className="pd-plan-controls">
              <span aria-live="polite">
                {zh
                  ? '不变 ' + (plan.lines.length - plan.edits.length) + ' 项'
                  : plan.lines.length - plan.edits.length + ' unchanged'}
              </span>
              <button disabled={busy} onClick={dismiss}>
                {zh ? '取消' : 'Cancel'}
              </button>
              <button
                className="pd-plan-submit"
                disabled={busy || failure || !plan.edits.length}
                onClick={() => void record(false)}
              >
                {busy
                  ? '…'
                  : zh
                    ? '确认改期 ' + plan.edits.length + ' 项'
                    : 'Reschedule ' + plan.edits.length + (plan.edits.length === 1 ? ' task' : ' tasks')}
              </button>
            </div>
          </>
        )}
      </section>
    </Dialog>
  )
}
