import { useEffect, useState, useRef } from 'react'
import { Check } from 'lucide-react'
import { useToast } from '../../../shared/ui/toast/toast'
import { useI18n } from '../../../shared/i18n/useI18n'
import Dialog from '../../../shared/ui/Dialog'
import { readWorldClockItems } from '../../../shared/prefs/preferences'
import { isUsTimeZone } from '../../dashboard/worldClock/usHolidays'
import { DEFAULT_WORK_HOURS } from '../../salary/salaryModel'
import { readSalaryState } from '../../salary/salaryStorage'
import { followUpPlan } from '../domain/followUpPlan'
import { formatClockMinutes } from '../reminderSnooze'
import { followUpDraft, followUpEdits } from '../domain/followUpDraft'
import { applyEdits } from '../application/taskEdits'
import { toRecurrenceDateKey } from '../domain/taskRecurrence'
import { addWorkdays, CHASE_INTERVAL_WORKDAYS } from '../domain/taskFollowUp'
import type { ProjectItem } from '../../../data/models/types'
import type { TaskItem } from '../tasks.types'
import './taskOperations.css'
import './followUpLetter.css'

const readSchedule = (now = Date.now()) => {
  const { workEnd, workdays, overrides, workStart } = readSalaryState().settings ?? DEFAULT_WORK_HOURS
  return {
    now, cities: readWorldClockItems(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    hours: { workEnd, workdays, overrides }, start: workStart,
  }
}

function planFor(settings: ReturnType<typeof readSchedule>, id: string) {
  const city = settings.cities.find(item => item.id === id)
  return city ? followUpPlan(settings.now, city, settings.zone, settings.hours) : null
}

const localTime = (time: number) => {
  const date = new Date(time)
  return toRecurrenceDateKey(date) + ' ' + formatClockMinutes(date.getHours() * 60 + date.getMinutes())
}

export default function FollowUpDialog({
  who,
  tasks,
  projectById,
  close,
}: {
  who: string
  tasks: TaskItem[]
  projectById: ReadonlyMap<string, ProjectItem>
  close: () => void
}) {
  const { language, t } = useI18n()
  const zh = language === 'zh'
  const toast = useToast()
  const [remaining, setRemaining] = useState(tasks)
  const [partial, setPartial] = useState(false)
  const [chosen, setChosen] = useState(
    () =>
      new Set(
        tasks
          .filter((task) => !task.dueDate || task.dueDate <= toRecurrenceDateKey(new Date()))
          .map((task) => task.id),
      ),
  )
  const [english, setEnglish] = useState(true)
  const [copying, setCopying] = useState(false)
  const [receipt, setReceipt] = useState<{ text: string; failed: boolean }>()
  useEffect(() => {
    if (!receipt || receipt.failed) return
    const timer = window.setTimeout(() => setReceipt(undefined), 2400)
    return () => window.clearTimeout(timer)
  }, [receipt])
  const [busy, setBusy] = useState(false)
  const [folded, setFolded] = useState(false)
  const [collect, setCollect] = useState(true)
  const [edited, setEdited] = useState<string>()
  const [settings, setSettings] = useState(() => readSchedule())
  const [cityId, setCityId] = useState('')
  const [early, setEarly] = useState(false)
  const [changed, setChanged] = useState(false)
  const city = settings.cities.find(item => item.id === cityId)
  const plan = planFor(settings, cityId)
  const defaultDue = addWorkdays(new Date(settings.now), CHASE_INTERVAL_WORKDAYS)
  const lock = useRef(false)
  const preview = useRef<HTMLTextAreaElement>(null)
  const selected = remaining.filter((task) => chosen.has(task.id))
  const draft = edited ?? followUpDraft(who, selected, english)
  const copied = receipt?.text === draft && !receipt.failed
  const copy = async () => {
    if (copying) return
    setCopying(true)
    try {
      await navigator.clipboard.writeText(draft)
      setReceipt({ text: draft, failed: false })
    } catch {
      if (preview.current?.value !== draft) return
      setReceipt({ text: draft, failed: true })
      setFolded(false)
      requestAnimationFrame(() => preview.current?.select())
    } finally {
      setCopying(false)
    }
  }
  const record = async (now: number) => {
    if (lock.current || !selected.length) return
    const fresh = readSchedule(now)
    const updated = planFor(fresh, cityId)
    const needsReview = cityId
      ? !updated || updated.reminderAt !== plan?.reminderAt || updated.local !== plan.local ||
        updated.remote !== plan.remote || updated.earlier !== plan.earlier ||
        fresh.cities.find(item => item.id === cityId)?.timeZone !== city?.timeZone
      : defaultDue !== addWorkdays(new Date(now), CHASE_INTERVAL_WORKDAYS) || fresh.start !== settings.start
    if (needsReview) {
      setSettings(fresh)
      setEarly(false)
      setChanged(true)
      return
    }
    lock.current = true
    setBusy(true)
    const edits = followUpEdits(
      selected,
      who,
      t('tasks.chase.logEntry', { date: toRecurrenceDateKey(new Date(now)) }),
      now,
      fresh.start,
      updated ? { dueDate: updated.dueDate, reminderAt: early && updated.earlier ? updated.earlier : updated.reminderAt } : undefined,
    )
    const { reverse, failed } = await applyEdits(edits)
    const skipped = failed.length || edits.length !== selected.length
    if (skipped) {
      const savedIds = new Set(reverse.map((edit) => edit.task.id))
      const pending = selected.filter((task) => !savedIds.has(task.id))
      setRemaining(pending)
      setChosen(new Set(pending.map((task) => task.id)))
      setPartial(true)
      setFolded(false)
      setBusy(false)
      setEdited(undefined)
      lock.current = false
    } else close()
    toast.push({
      variant: skipped ? 'error' : 'success',
      message:
        (zh ? `已记录 ${reverse.length} 项` : `Logged ${reverse.length}`) +
        (skipped ? (zh ? '，有事项已变更或未保存' : '. Some items changed or failed.') : ''),
      actionLabel: reverse.length ? t('tasks.undo') : undefined,
      onAction: async () => {
        const result = await applyEdits(reverse)
        if (result.failed.length) toast.push({ variant: 'error', message: t('tasks.flow.mutationFailed') })
      },
    })
  }
  return (
    <Dialog
      open
      panelClassName="follow-panel"
      onClose={() => {
        if (!lock.current) close()
      }}
      title={(zh ? (tasks.length > 1 ? '合并跟进 · ' : '安排跟进 · ') : 'Follow up · ') + who}
    >
      <div className="task-ops follow-together">
        <div className="task-ops__rows">
          {partial && (
            <p role="alert">
              {zh
                ? '仅列出未记录的事项。若数据已更改，请重新打开。'
                : 'Only unlogged items remain. Reopen if tasks changed.'}
            </p>
          )}
          {remaining.map((task) => (
            <label key={task.id}>
              <input
                type="checkbox"
                checked={chosen.has(task.id)}
                disabled={busy || edited !== undefined}
                onChange={(event) => {
                  const next = new Set(chosen)
                  if (event.target.checked) next.add(task.id)
                  else next.delete(task.id)
                  setFolded(false)
                  setChosen(next)
                }}
              />{' '}
              {task.title}
              <small>
                {[
                  task.projectId && projectById.get(task.projectId)?.title,
                  task.dueDate ?? (zh ? '尚未安排' : 'Unscheduled'),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </label>
          ))}
        </div>
        <div className="task-ops__actions">
          {edited !== undefined ? (
            <button
              disabled={busy}
              onClick={() => {
                setFolded(false)
                setEdited(undefined)
              }}
            >
              {zh ? '还原草稿后重选' : 'Reset draft to reselect'}
            </button>
          ) : (
            <button
              disabled={busy}
              onClick={() => {
                setFolded(false)
                setEnglish(!english)
              }}
            >
              {english ? '中文模板' : 'English template'}
            </button>
          )}
          <button
            type="button"
            disabled={busy || !selected.length || !draft.trim()}
            aria-expanded={!folded}
            onClick={() => {
              setCollect(false)
              setFolded(!folded)
            }}
          >
            {folded ? (zh ? '拆信重看' : 'Open draft') : zh ? '折好草稿' : 'Fold draft'}
          </button>
          <button
            className="fg-action follow-copy"
            aria-label={zh ? '复制草稿' : 'Copy draft'}
            aria-busy={copying}
            disabled={busy || copying || !selected.length || !draft.trim()}
            onClick={() => void copy()}
          >
            {copied
              ? <><Check className="fg-check" size={13} aria-hidden />{zh ? '已复制' : 'Copied'}</>
              : zh ? '复制草稿' : 'Copy draft'}
          </button>
        </div>
        <div className="follow-letter" data-sealed={folded}>
          <textarea
            inert={folded}
            aria-hidden={folded}
            aria-label={zh ? '跟进草稿' : 'Draft'}
            ref={preview}
            onFocus={() => setCollect(false)}
            rows={7}
            disabled={busy || !selected.length}
            value={selected.length ? draft : ''}
            onChange={(e) => {
              setCollect(false)
              setEdited(e.target.value)
            }}
          />
          {collect && selected.length > 1 && (
            <div className="follow-letter__lines" aria-hidden="true" onAnimationEnd={() => setCollect(false)}>
              {selected.slice(0, 3).map((item, index) => (
                <span key={item.id}>
                  {index + 1}. {item.title}
                </span>
              ))}
            </div>
          )}
          <button
            type="button"
            className="follow-letter__envelope"
            aria-label={zh ? '点蜡印展开草稿' : 'Break seal to read draft'}
            disabled={busy || !folded}
            aria-hidden={!folded}
            onClick={() => {
              setFolded(false)
              requestAnimationFrame(() => preview.current?.focus({ preventScroll: true }))
            }}
          >
            <span className="follow-letter__sides" />
            <span className="follow-letter__flap" />
            <span className="follow-letter__address">
              <small>{zh ? '草稿' : 'DRAFT'}</small>
              <strong>{who}</strong>
            </span>
            <span className="follow-letter__stamp">F</span>
            <span className="follow-letter__wax">&amp;</span>
          </button>
        </div>
        {receipt?.failed && receipt.text === draft && (
          <p role="alert">
            {zh ? '无法自动复制，已选中文字，请手动复制。' : 'Copy the selected text manually.'}
          </p>
        )}
        <div className="follow-next">
          <label>
            {zh ? '下次跟进 · 3 个工作日后' : 'Next follow-up · 3 working days later'}
            <select value={cityId} disabled={busy} onChange={event => {
              setSettings(readSchedule())
              setCityId(event.target.value)
              setChanged(false)
              setEarly(false)
            }}>
              <option value="">{zh ? '我的上班时间' : 'My start of day'}</option>
              {cityId && !city && <option value={cityId} disabled>{zh ? '城市已移除' : 'City removed'}</option>}
              {settings.cities.map(item => (
                <option key={item.id} value={item.id}>{[item.alias, item.label].filter(Boolean).join(' · ')}</option>
              ))}
            </select>
          </label>
          <div aria-live="polite">
            {!cityId ? (
              <span>{defaultDue} {formatClockMinutes(settings.start)}</span>
            ) : city && plan ? (
              <>
                <div className="follow-next__times">
                  <span>{zh ? '对方上班' : 'Their start'}<strong>{plan.remote}</strong></span>
                  <span>{zh ? '我的时间' : 'My time'}<strong>{plan.local}</strong></span>
                </div>
                <small>
                  {isUsTimeZone(city.timeZone)
                    ? (zh ? '跳过周末和美国联邦假日，实际休假以对方为准。' : 'Skips weekends and US federal holidays. Office closures may vary.')
                    : (zh ? '仅跳过周末，未计当地节假日。' : 'Skips weekends only. Local holidays are not included.')}
                  {plan.skipped.map(item => ` ${item.dateKey} ${zh ? item.zh : item.en}`).join(' · ')}
                </small>
                {plan.earlier && <label className="follow-next__early">
                  <input type="checkbox" disabled={busy} checked={early} onChange={event => setEarly(event.target.checked)} />
                  {zh ? '改在我下班时提醒' : 'Remind me at my workday’s end instead'} · {localTime(plan.earlier)}
                </label>}
              </>
            ) : <p role="alert">{zh ? '城市或工时无效，请重新选择。' : 'Invalid city or hours. Choose another option.'}</p>}
            {changed && <p role="alert">{zh ? '时间有变化，请核对后再确认。' : 'Schedule changed. Review before confirming.'}</p>}
          </div>
          <small className="follow-copy-status">
            <span className={copied ? 'invisible' : undefined}>
              {zh ? '仅复制文字，不会发送。确认已联系后才更新日期和提醒。' : 'Nothing is sent. Only logging contact changes dates and reminders.'}
            </span>
            <span role="status">{copied && (zh ? '已复制，跟进日期未变' : 'Copied. No dates changed.')}</span>
          </small>
        </div>
        <div className="task-ops__actions follow-actions">
          <button disabled={busy} onClick={close}>
            {zh ? '关闭' : 'Close'}
          </button>
          <button
            className="is-primary fg-action"
            aria-busy={busy}
            disabled={busy || !selected.length || (!!cityId && !plan)}
            onClick={() => void record(Date.now())}
          >
            {busy ? '…' : zh ? `已联系，记录 ${selected.length} 项` : `Log contact for ${selected.length}`}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
