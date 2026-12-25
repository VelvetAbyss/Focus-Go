import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../../../shared/i18n/useI18n'
import { createId } from '../../../shared/utils/ids'
import Dialog from '../../../shared/ui/Dialog'
import { usePremiumGate } from '../../premium/PremiumProvider'
import { parseQuickAdd, type ParsedQuickAdd } from '../parseQuickAdd'
import type { ProjectItem, TaskSubtask } from '../../../data/models/types'
import { describeTaskRecurrence } from './taskPresentation'
import './taskOperations.css'
import './pastePaper.css'

import { splitLines, type Line } from '../domain/pasteLines'
import { emitTasksChanged } from '../taskSync'

export type BatchItem = { parsed: ParsedQuickAdd; subtasks: TaskSubtask[] }
const joinLines = (rows: Line[]) =>
  rows.flatMap((row) => [row.raw, ...row.children.map((s) => '  ' + s)]).join('\n')
type Props = {
  source: string
  projects: ProjectItem[]
  projectId?: string
  onAdd: (raw: string, item: BatchItem) => Promise<boolean> | boolean
  onClose: (single?: string) => void
}
export default function TaskPastePreview({ source, projects, projectId, onAdd, onClose }: Props) {
  const { language, t } = useI18n()
  const zh = language === 'zh'
  const { canUse } = usePremiumGate()
  const nested = canUse('tasks.subtasks').allowed
  const [text, setText] = useState(source)
  const [preview, setPreview] = useState<{ line: Line; parsed: ParsedQuickAdd }[]>([])
  const [intro, setIntro] = useState(true)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const submitting = useRef(false)
  useEffect(() => {
    let disposed = false
    const timer = setTimeout(() => {
      void Promise.all(
        splitLines(text, nested).map(async (line) => ({
          line,
          parsed: await parseQuickAdd(line.raw, projects, projectId),
        })),
      )
        .then((rows) => {
          if (!disposed) setPreview(rows)
        })
        .catch(() => {
          if (!disposed) setFailed(true)
        })
    }, 120)
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [text, projects, projectId, nested])

  const confirm = async () => {
    if (submitting.current || !preview.length) return
    submitting.current = true
    setBusy(true)
    let saved = 0
    try {
      for (const { line, parsed } of preview) {
        const subtasks = line.children.map((title) => ({ id: createId(), done: false, title }))
        if (!(await onAdd(line.raw, { parsed, subtasks }))) break
        saved++
      }
    } catch {
      /* Keep only the unconfirmed rows for a retry. */
    } finally {
      submitting.current = false
      setBusy(false)
    }
    if (saved) emitTasksChanged('tasks:paste')
    if (saved === preview.length) onClose()
    else {
      const remaining = preview.slice(saved)
      setPreview(remaining)
      setText(joinLines(remaining.map((row) => row.line)))
      setFailed(true)
    }
  }
  return (
    <Dialog
      open
      title={zh ? '分行添加任务' : 'Add tasks by line'}
      onClose={() => {
        if (!submitting.current) onClose()
      }}
    >
      <div className="task-ops">
        <label>
          {zh ? '每行一项，直接修改或删去不需要的行。' : 'One task per line. Edit or remove lines below.'}
          {nested && (zh ? '缩进一行可添加子任务。' : ' Indent a line for a subtask.')}
          {/\[[xX]\]/.test(text) && (zh ? '已勾选的行会跳过。' : 'Checked lines are skipped.')}
          <textarea
            autoFocus
            rows={4}
            disabled={busy}
            value={text}
            onChange={(e) => {
              setIntro(false)
              setPreview([])
              setText(e.target.value)
              setFailed(false)
            }}
          />
        </label>
        <div
          className="task-ops__rows task-papers"
          data-splitting={(intro && !failed && preview.length > 1) || undefined}
          aria-live="polite"
        >
          {preview.map(({ line, parsed: p }, i) => (
            <div key={i} className="task-paper">
              {intro && !failed && i < 6 && preview.length > 1 && (
                <span className="task-paper__source" aria-hidden="true">
                  {line.raw}
                </span>
              )}
              <strong>{p.title}</strong>
              <small>
                {[
                  projects.find((item) => item.id === p.projectId)?.title,
                  p.dueDate,
                  p.reminderAt && new Date(p.reminderAt).toTimeString().slice(0, 5),
                  p.waitingOn && t('tasks.card.waitingOn', { who: p.waitingOn }),
                  p.priority && t(`tasks.priority.${p.priority}`),
                  describeTaskRecurrence(p.recurrence, t),
                  ...p.tags.map((tag) => '#' + tag),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
              {line.children.map((child, j) => (
                <small key={j}>↳ {child}</small>
              ))}
            </div>
          ))}
        </div>
        {failed && (
          <p role="alert">
            {zh ? '尚未全部添加，仅保留未成功的行。' : 'Only unsaved rows remain. Please retry.'}
          </p>
        )}
        <div className="task-ops__actions">
          <button disabled={busy} onClick={() => onClose(text.trim().replace(/\s*\n\s*/g, ' '))}>
            {zh ? '保留为一条' : 'Keep as one'}
          </button>
          <button disabled={busy || !preview.length} className="is-primary" onClick={() => void confirm()}>
            {busy ? '…' : zh ? `添加 ${preview.length} 项` : `Add ${preview.length} tasks`}
          </button>
        </div>
      </div>
    </Dialog>
  )
}
