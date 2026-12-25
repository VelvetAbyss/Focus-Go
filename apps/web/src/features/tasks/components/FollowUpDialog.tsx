import { useState, useRef } from 'react'
import { useToast } from '../../../shared/ui/toast/toast'
import { useI18n } from '../../../shared/i18n/useI18n'
import Dialog from '../../../shared/ui/Dialog'
import { workStartMinutes } from '../reminderSnooze'
import { followUpDraft, followUpEdits } from '../domain/followUpDraft'
import { applyEdits } from '../application/taskEdits'
import { toRecurrenceDateKey } from '../domain/taskRecurrence'
import { addWorkdays, CHASE_INTERVAL_WORKDAYS } from '../domain/taskFollowUp'
import type { ProjectItem } from '../../../data/models/types'
import type { TaskItem } from '../tasks.types'
import './taskOperations.css'
import './followUpLetter.css'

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
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [folded, setFolded] = useState(false)
  const [collect, setCollect] = useState(true)
  const [edited, setEdited] = useState<string>()
  const lock = useRef(false)
  const preview = useRef<HTMLTextAreaElement>(null)
  const selected = remaining.filter((task) => chosen.has(task.id))
  const draft = edited ?? followUpDraft(who, selected, english)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft)
      setError(false)
      toast.push({ message: zh ? '已复制，跟进日期未变' : 'Copied. No dates changed.' })
    } catch {
      setError(true)
      setFolded(false)
      requestAnimationFrame(() => preview.current?.select())
    }
  }
  const record = async (now: number) => {
    if (lock.current || !selected.length) return
    lock.current = true
    setBusy(true)
    const edits = followUpEdits(
      selected,
      who,
      t('tasks.chase.logEntry', { date: toRecurrenceDateKey(new Date(now)) }),
      now,
      workStartMinutes(),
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
      onClose={() => {
        if (!lock.current) close()
      }}
      title={(zh ? '合并跟进 · ' : 'Follow up · ') + who}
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
          <button disabled={busy || !selected.length || !draft.trim()} onClick={() => void copy()}>
            {zh ? '复制草稿' : 'Copy draft'}
          </button>
        </div>
        <div className="follow-letter" data-sealed={folded}>
          <textarea
            inert={folded}
            aria-hidden={folded}
            aria-label={zh ? '跟进草稿' : 'Draft'}
            ref={preview}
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
        {error && (
          <p role="alert">
            {zh ? '无法自动复制，已选中文字，请手动复制。' : 'Copy the selected text manually.'}
          </p>
        )}
        <small>
          {zh
            ? '仅复制文字，不会发送消息。确认已联系后，下次跟进为 '
            : 'Nothing is sent. Confirm contact to set the next follow-up for '}
          {addWorkdays(new Date(), CHASE_INTERVAL_WORKDAYS)}
        </small>
        <div className="task-ops__actions">
          <button disabled={busy} onClick={close}>
            {zh ? '关闭' : 'Close'}
          </button>
          <button
            className="is-primary"
            disabled={busy || !selected.length}
            onClick={() => void record(Date.now())}
          >
            {busy ? '…' : zh ? `已联系，记录 ${selected.length} 项` : `Log contact for ${selected.length}`}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
