import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import TaskPastePreview, { type BatchItem } from './TaskPastePreview'
import { Paperclip, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useI18n } from '../../../shared/i18n/useI18n'
import type { ProjectItem, TaskAttachment } from '../../../data/models/types'
import { useToast } from '../../../shared/ui/toast/toast'
import { getDroppedImageFiles, getPastedImageFiles } from '../../../shared/util/clipboard'
import {
  TASK_ATTACHMENT_LIMIT,
  type ProcessRejectReason,
  processFilesForComposer,
} from '../application/taskAttachments'
import TaskAttachmentChip from './TaskAttachmentChip'
import { parseQuickAdd, type ParsedQuickAdd } from '../parseQuickAdd'
import { describeTaskRecurrence } from './taskPresentation'
import { appIntlLocale } from '../../../shared/i18n/format'

export type TaskAddComposerHandle = {
  focus: () => void
}

type TaskAddComposerProps = {
  onSubmit: (title: string, attachments?: TaskAttachment[], projectId?: string, batch?: BatchItem) => Promise<boolean> | boolean
  compact?: boolean
  plain?: boolean
  hero?: boolean
  placeholder?: string
  projects?: ProjectItem[]
  selectedProjectId?: string
  onProjectChange?: (projectId: string | undefined) => void
  projectLocked?: boolean
}

const DISCOVERY_STORAGE_KEY = 'focusgo.composer.discovered'
const ATTRACT_DELAY_MS = 800
const ATTRACT_DURATION_MS = 3400
const CELEBRATE_MS = 540

type HeroPhase = 'idle' | 'attracting' | 'breathing' | 'discovered'

const readDiscovered = () => {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(DISCOVERY_STORAGE_KEY) === '1'
  } catch {
    return true
  }
}

const writeDiscovered = () => {
  try {
    window.localStorage.setItem(DISCOVERY_STORAGE_KEY, '1')
  } catch {
    // ignore
  }
}

const TaskAddComposer = forwardRef<TaskAddComposerHandle, TaskAddComposerProps>(function TaskAddComposer(
  {
    onSubmit,
    compact = false,
    plain = false,
    hero = false,
    placeholder,
    projects = [],
    selectedProjectId,
    onProjectChange,
    projectLocked = false,
  },
  ref,
) {
  const { t } = useI18n()
  const toast = useToast()
  const [title, setTitle] = useState('')
  const [paste, setPaste] = useState('')
  const [inputShaking, setInputShaking] = useState(false)
  const [isFocused, setIsFocused] = useState(false)
  const [phase, setPhase] = useState<HeroPhase>(hero ? 'idle' : 'discovered')
  const [justSubmitted, setJustSubmitted] = useState(false)
  const [attachments, setAttachments] = useState<TaskAttachment[]>([])
  const [isProcessing, setIsProcessing] = useState(false)
  const [isDragOver, setIsDragOver] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const celebrateTimerRef = useRef<number | null>(null)
  const dragCounterRef = useRef(0)

  const attachmentsEnabled = hero

  useImperativeHandle(ref, () => ({
    focus: () => inputRef.current?.focus(),
  }))

  useEffect(() => {
    if (!hero) {
      setPhase('discovered')
      return
    }
    if (readDiscovered()) {
      setPhase('discovered')
      return
    }
    const t1 = window.setTimeout(() => setPhase('attracting'), ATTRACT_DELAY_MS)
    const t2 = window.setTimeout(() => setPhase('breathing'), ATTRACT_DELAY_MS + ATTRACT_DURATION_MS)
    return () => {
      window.clearTimeout(t1)
      window.clearTimeout(t2)
    }
  }, [hero])

  useEffect(() => {
    return () => {
      if (celebrateTimerRef.current) window.clearTimeout(celebrateTimerRef.current)
    }
  }, [])

  const markDiscovered = () => {
    writeDiscovered()
    setPhase('discovered')
  }

  const rejectMessages = useMemo<Record<ProcessRejectReason, string>>(
    () => ({
      'invalid-mime': t('tasks.attachments.invalidType'),
      'too-large': t('tasks.attachments.tooLarge'),
      'compress-failed': t('tasks.attachments.compressFailed'),
    }),
    [t],
  )

  const ingestFiles = useCallback(
    async (files: File[]) => {
      if (!attachmentsEnabled || files.length === 0) return
      setIsProcessing(true)
      try {
        const result = await processFilesForComposer(files, attachments.length)
        if (result.added.length > 0) {
          setAttachments((prev) => [...prev, ...result.added])
        }
        if (result.truncatedByBatch > 0) {
          toast.push({ message: t('tasks.attachments.limitPerBatch'), variant: 'info' })
        }
        if (result.truncatedByTotal > 0) {
          toast.push({ message: t('tasks.attachments.limitTotal'), variant: 'info' })
        }
        const seenReasons = new Set<ProcessRejectReason>()
        for (const rejection of result.rejected) {
          if (seenReasons.has(rejection.reason)) continue
          seenReasons.add(rejection.reason)
          toast.push({ message: rejectMessages[rejection.reason], variant: 'error' })
        }
      } finally {
        setIsProcessing(false)
      }
    },
    [attachmentsEnabled, attachments.length, rejectMessages, t, toast],
  )

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const handlePaste = useCallback(
    (event: React.ClipboardEvent<HTMLFormElement>) => {
      if (!attachmentsEnabled) return
      const text = event.clipboardData?.getData?.('text/plain') ?? ''
      if (event.target === inputRef.current && !title.trim() && !attachments.length && !isProcessing && text.split(/\r?\n/).filter(s => s.trim()).length > 1) {
        event.preventDefault()
        setPaste(text)
        return
      }
      const files = getPastedImageFiles(event.nativeEvent)
      if (!files.length) return
      event.preventDefault()
      void ingestFiles(files)
    },
    [attachmentsEnabled, ingestFiles, attachments.length, title, isProcessing],
  )

  const handleDragEnter = (event: React.DragEvent<HTMLFormElement>) => {
    if (!attachmentsEnabled) return
    const types = event.dataTransfer?.types
    const hasFile = types && Array.from(types).includes('Files')
    if (!hasFile) return
    dragCounterRef.current += 1
    setIsDragOver(true)
  }
  const handleDragOver = (event: React.DragEvent<HTMLFormElement>) => {
    if (!attachmentsEnabled) return
    if (event.dataTransfer?.types && Array.from(event.dataTransfer.types).includes('Files')) {
      event.preventDefault()
    }
  }
  const handleDragLeave = () => {
    if (!attachmentsEnabled) return
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) setIsDragOver(false)
  }
  const handleDrop = (event: React.DragEvent<HTMLFormElement>) => {
    if (!attachmentsEnabled) return
    const files = getDroppedImageFiles(event.nativeEvent)
    if (files.length === 0) {
      dragCounterRef.current = 0
      setIsDragOver(false)
      return
    }
    event.preventDefault()
    dragCounterRef.current = 0
    setIsDragOver(false)
    void ingestFiles(files)
  }

  const handleFilePicker = () => {
    fileInputRef.current?.click()
  }
  const handleFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (files.length === 0) return
    void ingestFiles(files)
  }

  const handleSubmit = async () => {
    const nextTitle = title.trim()
    if (!nextTitle) {
      setInputShaking(false)
      requestAnimationFrame(() => setInputShaking(true))
      requestAnimationFrame(() => inputRef.current?.focus())
      return
    }
    if (isProcessing) return

    const submitAttachments = attachmentsEnabled && attachments.length > 0 ? attachments : undefined
    const didCreate = await onSubmit(nextTitle, submitAttachments, selectedProjectId)
    if (!didCreate) return

    markDiscovered()
    setTitle('')
    setAttachments([])
    if (hero) {
      setJustSubmitted(false)
      requestAnimationFrame(() => setJustSubmitted(true))
      if (celebrateTimerRef.current) window.clearTimeout(celebrateTimerRef.current)
      celebrateTimerRef.current = window.setTimeout(() => setJustSubmitted(false), CELEBRATE_MS)
    }
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const hasText = title.trim().length > 0

  // Show what the quick-add syntax picked up ("明天", "#工作", "!1", "下午3点") before
  // the task is created, so a date that wasn't meant as one can be fixed first.
  const [parsedFor, setParsedFor] = useState<{ text: string; result: ParsedQuickAdd } | null>(null)
  useEffect(() => {
    const text = title.trim()
    if (!text) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void parseQuickAdd(text, projects, selectedProjectId).then((result) => {
        if (!cancelled) setParsedFor({ text, result })
      })
    }, 160)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [title, projects, selectedProjectId])
  const parseHints = useMemo(() => {
    const result = parsedFor && parsedFor.text === title.trim() ? parsedFor.result : null
    if (!result) return []
    const locale = appIntlLocale()
    const hints: string[] = []
    if (result.dueDate) {
      const date = new Date(`${result.dueDate}T12:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric', weekday: 'short' })
      hints.push(t('tasks.quickAdd.due', { date }))
    }
    if (result.reminderAt) {
      const time = new Date(result.reminderAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
      hints.push(t('tasks.quickAdd.reminder', { time }))
    }
    if (result.waitingOn) hints.push(t('tasks.card.waitingOn', { who: result.waitingOn }))
    const repeatLabel = describeTaskRecurrence(result.recurrence, t)
    if (repeatLabel) hints.push(`↻ ${repeatLabel}`)
    if (result.priority) hints.push(t('tasks.quickAdd.priority', { level: t(`tasks.priority.${result.priority}`) }))
    result.tags.forEach((tag) => hints.push(`#${tag}`))
    if (result.projectId && result.projectId !== selectedProjectId) {
      const project = projects.find((item) => item.id === result.projectId)
      if (project) hints.push(project.title)
    }
    return hints
  }, [parsedFor, projects, selectedProjectId, t, title])
  const canAddMore = attachments.length < TASK_ATTACHMENT_LIMIT
  const projectPickerEnabled = Boolean(onProjectChange) && projects.length > 0
  const selectedProject = selectedProjectId ? projects.find((project) => project.id === selectedProjectId) : undefined

  return (
    <>
    <form
      className={cn(
        'tasks-fg__composer mt-4 rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] bg-transparent p-3 shadow-none backdrop-blur-none transition-all duration-300',
        compact ? 'mt-3 rounded-[var(--radius-lg)] p-2.5' : '',
        plain && !hero ? 'mt-0 rounded-none border-x-0 border-b-0 border-t bg-transparent px-4 py-3 shadow-none backdrop-blur-none' : '',
        hero ? 'tasks-fg__composer--hero mt-0 rounded-none border-0 bg-transparent px-4 py-3 shadow-none backdrop-blur-none' : '',
        hero && phase === 'attracting' ? 'is-attracting' : '',
        hero && phase === 'breathing' ? 'is-breathing' : '',
        hero && justSubmitted ? 'just-submitted' : '',
        hero && isDragOver ? 'is-drag-over' : '',
        isFocused && !plain && !hero && 'border-[color-mix(in_srgb,var(--text-primary)_14%,transparent)] shadow-[var(--shadow-pop)]',
        isFocused && plain && !hero && 'border-t-primary/20 bg-transparent',
      )}
      onSubmit={(event) => {
        event.preventDefault()
        void handleSubmit()
      }}
      onPaste={attachmentsEnabled ? handlePaste : undefined}
      onDragEnter={attachmentsEnabled ? handleDragEnter : undefined}
      onDragOver={attachmentsEnabled ? handleDragOver : undefined}
      onDragLeave={attachmentsEnabled ? handleDragLeave : undefined}
      onDrop={attachmentsEnabled ? handleDrop : undefined}
    >
      {hero ? <div className="tasks-fg__hero-shimmer" aria-hidden="true" /> : null}
      {attachmentsEnabled && attachments.length > 0 ? (
        <div className="tasks-fg__chip-strip relative z-[1] mb-2 flex gap-2 overflow-x-auto pb-1">
          {attachments.map((attachment) => (
            <TaskAttachmentChip
              key={attachment.id}
              attachment={attachment}
              onRemove={removeAttachment}
              removeLabel={t('tasks.attachments.remove')}
            />
          ))}
        </div>
      ) : null}
      {attachmentsEnabled ? (
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={handleFileInputChange}
        />
      ) : null}
      <div
        className={cn(
          'tasks-workspace-composer-field flex items-center gap-3 rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] bg-[color-mix(in_srgb,var(--text-primary)_4%,transparent)] px-3 py-2 transition-all duration-300',
          compact ? 'rounded-[var(--radius-md)] px-2.5 py-2' : '',
          plain && !hero ? 'flex-1 gap-2 rounded-lg bg-transparent px-3 py-1.5' : '',
          hero ? 'flex-1 gap-3 rounded-xl border-[color:var(--rule-strong)] bg-[color:var(--paper-sunken)] px-3.5 py-2.5' : '',
          isFocused && !plain && !hero && 'border-[color-mix(in_srgb,var(--text-primary)_18%,transparent)] bg-[var(--bg-elevated)] shadow-[0_0_0_3px_rgba(148,163,184,0.15)]',
          isFocused && plain && !hero && 'border-ring/60 bg-transparent ring-2 ring-ring/15',
          isFocused && hero && 'border-[color:color-mix(in_srgb,var(--accent-action)_60%,transparent)] shadow-[0_0_0_4px_color-mix(in_srgb,var(--ink-1)_16%,transparent)]',
        )}
      >
        <span
          className={cn(
            'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-elevated)] text-[var(--text-tertiary)] shadow-sm transition-all duration-300',
            plain && !hero && 'h-4 w-4 rounded-none bg-transparent text-muted-foreground shadow-none',
            hero && 'tasks-fg__hero-plus h-5 w-5 rounded-none bg-transparent text-[color:var(--accent-action)] shadow-none',
            isFocused && !plain && !hero && 'bg-primary/8 text-primary shadow-none',
            isFocused && plain && !hero && 'text-primary',
          )}
          style={hero ? { transition: 'transform 320ms cubic-bezier(0.22,1,0.36,1)' } : undefined}
        >
          <Plus
            className={cn(
              'transition-transform duration-300',
              hero ? 'h-[18px] w-[18px]' : 'h-4 w-4',
              isFocused ? 'rotate-90 scale-110' : 'rotate-0',
            )}
            strokeWidth={hero ? 2.4 : 2}
          />
        </span>
        {attachmentsEnabled ? (
          <button
            type="button"
            onClick={handleFilePicker}
            disabled={!canAddMore}
            aria-label={t('tasks.attachments.pickFile')}
            title={t('tasks.attachments.pickFile')}
            className={cn(
              'tasks-fg__paperclip inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md',
              'text-[color:color-mix(in_srgb,var(--accent-action)_70%,var(--text-secondary,#6b6357))]',
              'transition-all duration-200',
              'hover:bg-[color:color-mix(in_srgb,var(--accent-action)_12%,transparent)] hover:text-[color:var(--accent-action)] hover:scale-105',
              'active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent-action)_40%,transparent)]',
              'disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:scale-100',
            )}
            style={{ transitionTimingFunction: 'cubic-bezier(0.22,1,0.36,1)' }}
          >
            <Paperclip className="h-[15px] w-[15px]" strokeWidth={2.2} />
          </button>
        ) : null}
        {projectPickerEnabled ? (
          <label
            className={cn(
              'tasks-fg__project-picker',
              selectedProject && 'is-selected',
              hero && 'tasks-fg__project-picker--hero',
              projectLocked && 'opacity-80',
            )}
            title={selectedProject?.title ?? t('tasks.drawer.projectUnassigned')}
          >
            <span className="tasks-fg__project-label">{t('tasks.drawer.project')}</span>
            <span
              className="tasks-fg__project-marker"
              style={selectedProject?.color ? { background: selectedProject.color } : undefined}
              aria-hidden
            />
            <select
              value={selectedProjectId ?? '__none__'}
              disabled={projectLocked}
              aria-label={t('tasks.drawer.project')}
              className="tasks-fg__project-select"
              onChange={(event) => {
                const value = event.target.value
                onProjectChange?.(value === '__none__' ? undefined : value)
              }}
            >
              <option value="__none__">{t('tasks.drawer.projectUnassigned')}</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.title}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <input
          ref={inputRef}
          className={cn(
            'tasks-fg__input h-auto min-h-0 border-0 bg-transparent px-0 py-0 text-ui shadow-none outline-none placeholder:text-muted-foreground focus-visible:ring-0',
            compact ? 'text-label' : '',
            plain && !hero ? 'flex-1 text-sm placeholder:text-muted-foreground/60' : '',
            hero ? 'flex-1 text-body font-medium placeholder:text-muted-foreground/85 placeholder:transition-colors placeholder:duration-300 caret-[color:var(--accent-action)]' : '',
            inputShaking ? 'is-shaking' : '',
          )}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onAnimationEnd={() => setInputShaking(false)}
          onFocus={() => {
            setIsFocused(true)
            if (hero) markDiscovered()
          }}
          onBlur={() => setIsFocused(false)}
          placeholder={placeholder ?? t('modules.tasks.addPlaceholder')}
        />
        {hero ? (
          <kbd
            className={cn(
              'hidden sm:inline-flex items-center justify-center rounded border border-[color:color-mix(in_srgb,var(--accent-action)_30%,transparent)] bg-[color:color-mix(in_srgb,var(--accent-action)_10%,transparent)] px-1.5 py-0.5 font-mono text-meta font-medium leading-none text-[color:var(--accent-action)] transition-all duration-300 ease-out',
              hasText ? 'pointer-events-none opacity-0 -translate-x-1 scale-90' : 'opacity-90 translate-x-0 scale-100 hover:bg-[color:color-mix(in_srgb,var(--accent-action)_18%,transparent)] hover:scale-105',
            )}
            style={{ letterSpacing: 0, transitionTimingFunction: 'cubic-bezier(0.22,1,0.36,1)' }}
            aria-label="Press N to add a task"
          >
            N
          </kbd>
        ) : null}
        <Button
          type="submit"
          className={cn(
            'tasks-fg__add-btn h-8 shrink-0 rounded-full px-3 text-meta font-semibold shadow-none gap-1.5',
            'transition-all duration-300',
            compact ? 'h-7 px-2.5 text-meta' : '',
            plain && !hero ? 'rounded-md px-3 text-xs' : '',
            hero
              ? cn(
                  'rounded-md px-3 text-xs bg-[color:var(--accent-action)] text-[color:var(--cta-fg)]',
                  'hover:bg-[color:color-mix(in_srgb,var(--accent-action)_88%,var(--bg-elevated))] hover:shadow-[0_6px_16px_-6px_color-mix(in_srgb,var(--ink-1)_50%,transparent)]',
                  'active:scale-[0.96]',
                  hasText
                    ? 'opacity-100 scale-100 shadow-[0_2px_10px_-2px_color-mix(in_srgb,var(--ink-1)_40%,transparent)]'
                    : 'opacity-60 scale-[0.94] shadow-none',
                )
              : hasText
                ? 'opacity-100 translate-x-0 transition-all duration-200'
                : 'opacity-0 translate-x-2 pointer-events-none transition-all duration-200',
          )}
          style={hero ? { transitionTimingFunction: 'cubic-bezier(0.34,1.56,0.64,1)' } : undefined}
          size="sm"
          disabled={!hasText}
        >
          {t('modules.tasks.add')}
          <kbd
            className="inline-flex items-center justify-center rounded border border-current/25 bg-current/10 px-1 font-mono text-meta font-normal leading-none opacity-80"
            style={{ letterSpacing: 0 }}
          >
            ⏎
          </kbd>
        </Button>
      </div>
      {hasText && parseHints.length > 0 ? (
        <p className="tasks-fg__parse-hint relative z-[1] mt-1.5 truncate px-1 text-meta text-ink-3" aria-live="polite">
          <span className="text-ink-2">{t('tasks.quickAdd.recognized')}</span>
          {parseHints.map((hint) => (
            <span key={hint}> · {hint}</span>
          ))}
        </p>
      ) : null}
    </form>
    {paste && <TaskPastePreview source={paste} projects={projects} projectId={selectedProjectId}
      onAdd={(raw, batch) => onSubmit(raw, undefined, selectedProjectId, batch)}
      onClose={single => { setPaste(''); if (single) setTitle(single); requestAnimationFrame(() => inputRef.current?.focus()) }}
    />}
    </>
  )
})

export default TaskAddComposer
