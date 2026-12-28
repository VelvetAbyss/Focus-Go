import * as Dialog from '@radix-ui/react-dialog'
import { Check, Copy, X } from 'lucide-react'
import { useRef, useState, type ReactElement } from 'react'
import { useI18n } from '../../../shared/i18n/useI18n'
import { buildReportText, type TaskProgressSummary } from '../domain/taskProgressSummary'
import './ReportPreview.css'

type Report = Pick<TaskProgressSummary, 'period' | 'projects' | 'range'>

export default function ReportPreview({ report, children }: { report: Report; children: ReactElement }) {
  // Freeze the report while choosing recipients' projects, even if sync adds a new one.
  const [snapshot, setSnapshot] = useState<Report>()
  return (
    <Dialog.Root open={!!snapshot} onOpenChange={open => setSnapshot(open ? report : undefined)}>
      <Dialog.Trigger asChild>{children}</Dialog.Trigger>
      {snapshot && <PreviewPanel report={snapshot} />}
    </Dialog.Root>
  )
}

function PreviewPanel({ report }: { report: Report }) {
  const { language, t } = useI18n()
  const zh = language === 'zh'
  const [selected, setSelected] = useState(() => new Set(report.projects))
  const [result, setResult] = useState<'idle' | 'busy' | 'copied' | 'manual'>('idle')
  const preview = useRef<HTMLTextAreaElement>(null)
  const projects = report.projects.filter(project => selected.has(project))
  const text = projects.length ? buildReportText({ ...report, projects }, zh) : ''
  const choose = (next: typeof selected) => {
    setSelected(next)
    setResult('idle')
  }
  const copy = async () => {
    if (!text || result === 'busy') return
    setResult('busy')
    try {
      await navigator.clipboard.writeText(text)
      setResult('copied')
    } catch {
      preview.current?.focus()
      preview.current?.select()
      setResult('manual')
    }
  }
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="report-shade" />
      <Dialog.Content className="report-preview" onClick={e => e.stopPropagation()}>
        <header>
          <Dialog.Title>{zh ? '按项目复制' : 'Copy by project'}</Dialog.Title>
          <Dialog.Close aria-label={zh ? '关闭' : 'Close'}><X size={18} /></Dialog.Close>
        </header>
        <Dialog.Description>{zh ? '只复制下方预览中的文字。' : 'Only the text in the preview will be copied.'}</Dialog.Description>
        <fieldset disabled={result === 'busy'}>
          <legend>{zh ? '已选项目' : 'Selected projects'} · {projects.length}/{report.projects.length}</legend>
          <div className="report-pick">
            <button type="button" onClick={() => choose(new Set(report.projects))}>{zh ? '全选' : 'Select all'}</button>
            <button type="button" onClick={() => choose(new Set())}>{zh ? '清空' : 'Clear'}</button>
          </div>
          <div className="report-list">
            {report.projects.map((project, index) => (
              <label key={index}>
                <input type="checkbox" checked={selected.has(project)} onChange={event => {
                  const next = new Set(selected)
                  if (event.target.checked) next.add(project)
                  else next.delete(project)
                  choose(next)
                }} />
                <span>{project.projectId ? project.projectTitle : t('taskRecap.unassigned')}</span>
                <small>{project.completedTaskCount} {t('taskRecap.row.tasks')} · {project.completedSubtaskCount} {t('taskRecap.row.subtasks')}</small>
              </label>
            ))}
          </div>
        </fieldset>
        <textarea ref={preview} readOnly value={text} aria-label={zh ? '复制预览' : 'Copy preview'}
          placeholder={zh ? '请先选择项目' : 'Select a project to preview'} />
        <footer>
          <span role="status">
            {result === 'manual' && (zh ? '已选中文字，请手动复制。' : 'Copy the selected text manually.')}
            {result === 'copied' && t('taskRecap.copyToast')}
          </span>
          <button type="button" disabled={!text || result === 'busy'} onClick={() => void copy()}>
            {result === 'copied' ? <Check size={15} /> : <Copy size={15} />}
            {zh ? '复制预览内容' : 'Copy preview'}
          </button>
        </footer>
      </Dialog.Content>
    </Dialog.Portal>
  )
}
