import { useEditorExit } from '../../shared/navigation/useEditorExit'
import CrmTaskLink from '../crm/CrmTaskLink'
import { playInteractionSound, playTaskStatusSound } from '../../shared/sound/interactionSounds'
import { type Ref, useCallback, useEffect, useEffectEvent, useImperativeHandle, useId, useMemo, useRef, useState } from 'react'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useInRouterContext, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, CalendarDays, Check, Clock3, ExternalLink, Flag, Link2, LoaderCircle, MoreHorizontal, Pin, Play, Plus, Repeat, RotateCcw, Send, Target, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import {
  Select as ShadcnSelect,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { ScrollArea } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'
import Dialog from '../../shared/ui/Dialog'
import AnimatedPlanCheckbox from '../../shared/ui/AnimatedPlanCheckbox'
import { DatePicker } from '../../shared/ui/DatePicker'
import { DateRangePicker } from '../../shared/ui/DateRangePicker'
import { DateTimePicker } from '../../shared/ui/DateTimePicker'
import { tasksRepo } from '../../data/repositories/tasksRepo'
import { createId } from '../../shared/utils/ids'
import { useToast } from '../../shared/ui/toast/toast'
import type { TaskItem, TaskPriority, TaskStatus } from './tasks.types'
import type { ProjectItem } from '../../data/models/types'
import { useAddInputComposer } from '../../shared/hooks/useAddInputComposer'
import { Popover, PopoverContent, PopoverTrigger } from '../../shared/ui/popover'
import { emitTasksChanged } from './taskSync'
import { useTaskDeletion } from './application/useTaskDeletion'
import TaskAttachmentsSection from './components/TaskAttachmentsSection'
import TaskNotesPanel, { type NoteSaveState, type TaskNotesPanelProps } from './components/TaskNotesPanel'
import TaskProgressCard from './components/TaskProgressCard'
import TaskProjectAssignCard from './components/TaskProjectAssignCard'
import { TASK_PRIORITY_CONFIG, TASK_STATUS_CONFIG, describeTaskRecurrence, formatTaskDate, formatTaskDateTime, getTaskTagTone } from './components/taskPresentation'
import { addDaysToKey, buildNextOccurrence, nextRecurrenceDate, recurrenceFromOption, recurrenceOptionValue } from './domain/taskRecurrence'
import { safeSourceUrl, sourceLabel, withChase } from './domain/taskFollowUp'
import { getPlatform } from '../../platform'
import { workStartMinutes } from './reminderSnooze'
import { getTaskWaitingDays } from './domain/taskRules'
import { toDateKey } from '../../shared/utils/time'
import { useI18n } from '../../shared/i18n/useI18n'
import { HelpBadge } from '../../shared/ui/HelpBadge'
import { useAuthGate } from '../auth/AuthGateContext'
import { usePremiumGate } from '../premium/PremiumProvider'
import PremiumMark from '../premium/PremiumMark'
import FocusOnTaskButton from '../focus/FocusOnTaskButton'
import { buildNoteRouteWithReturn, readCrmReturnPath, readNoteReturnPath, withTaskContext } from '../../shared/navigation/returnPath'
import './task-detail-theme.css'
import './tasks-workspace.css'

const RoutedTaskNotesPanel = ({ taskId, ...props }: TaskNotesPanelProps) => {
  const location = useLocation()
  const navigate = useNavigate()
  return <TaskNotesPanel
    taskId={taskId}
    {...props}
    onOpenInNotes={(noteId) => navigate(buildNoteRouteWithReturn(noteId, withTaskContext(`${location.pathname}${location.search}`, taskId)))}
  />
}

const RoutedTaskReturn = ({ taskId, beforeLeave }: { taskId: string; beforeLeave: () => Promise<boolean> }) => {
  const { t } = useI18n()
  const location = useLocation()
  const navigate = useNavigate()
  const source = readNoteReturnPath(location.search) ?? readCrmReturnPath(location.search)
  if (!source || new URLSearchParams(location.search).get('task') !== taskId) return null
  return (
    <Button variant="outline" size="sm" className="h-8 rounded-full px-3 text-meta" onClick={async () => { if (await beforeLeave()) navigate(source) }}>
      <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
      {t(source.startsWith('/crm?') ? 'navigation.backToCustomer' : 'navigation.backToNote')}
    </Button>
  )
}

type TaskDrawerProps = {
  beforeLeaveRef?: Ref<() => Promise<boolean>>
  open: boolean
  task: TaskItem | null
  projects?: ProjectItem[]
  onClose: () => void
  onUpdated: (task: TaskItem) => void
  onDeleted: (id: string) => void
  onRequestDelete?: (task: TaskItem) => void
}

const priorityOptions: TaskPriority[] = ['high', 'medium', 'low']
// The repeat presets; a custom interval from quick-add ("每 3 天") is listed as well when present.
const RECURRENCE_PRESETS = ['daily:1', 'weekdays:1', 'weekly:1', 'weekly:2', 'monthly:1', 'yearly:1']
// Every status the drawer's 更多 menu can move to, in the order they're offered.
const STATUS_MENU: { status: TaskStatus; labelKey: 'tasks.status.markTodo' | 'tasks.status.doing' | 'tasks.status.markWaiting' | 'tasks.status.markVerify' | 'tasks.status.done' | 'tasks.status.markDropped' }[] = [
  { status: 'todo', labelKey: 'tasks.status.markTodo' },
  { status: 'doing', labelKey: 'tasks.status.doing' },
  { status: 'waiting', labelKey: 'tasks.status.markWaiting' },
  { status: 'verify', labelKey: 'tasks.status.markVerify' },
  { status: 'done', labelKey: 'tasks.status.done' },
  { status: 'dropped', labelKey: 'tasks.status.markDropped' },
]
const OUTLINE_PILL = 'h-8 rounded-full border-[color-mix(in_srgb,var(--text-primary)_15%,transparent)] px-3.5 text-meta font-semibold hover:border-[color-mix(in_srgb,var(--text-primary)_25%,transparent)] hover:bg-[color:var(--surface-hover)]'
const CTA_PILL = 'h-8 rounded-full border-0 bg-[var(--cta-bg)] px-3.5 text-meta font-semibold text-[color:var(--cta-fg)] hover:bg-[var(--cta-bg-hover)]'
const defaultTagOptions = ['work', 'life', 'health', 'study', 'finance', 'family']
const TASK_DRAWER_WIDTH_STORAGE_KEY = 'task_drawer_width_v1'
const TASK_DRAWER_SPLIT_STORAGE_KEY = 'task_drawer_split_ratio_v2'
const TASK_DRAWER_MIN_WIDTH = 1100
const TASK_DRAWER_MAX_WIDTH = 1800
const TASK_DRAWER_MIN_LEFT_RATIO = 0.45
const TASK_DRAWER_MAX_LEFT_RATIO = 0.75
const TASK_DRAWER_TOGGLE_RATIO_A = 0.6
const TASK_DRAWER_TOGGLE_RATIO_B = 0.7
type SubtaskFilter = 'all' | 'todo' | 'done'

const equalStringArrays = (a: string[], b: string[]) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

const equalSubtasks = (a: TaskItem['subtasks'], b: TaskItem['subtasks']) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]
    const right = b[i]
    if (!left || !right) return false
    if (left.id !== right.id || left.title.trim() !== right.title.trim() || left.done !== right.done) return false
  }
  return true
}

const getReminderDateParts = (value?: number) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return { reminderDate: '', reminderTime: '' }
  const date = new Date(value)
  const y = date.getFullYear()
  const m = `${date.getMonth() + 1}`.padStart(2, '0')
  const d = `${date.getDate()}`.padStart(2, '0')
  const hh = `${date.getHours()}`.padStart(2, '0')
  const mm = `${date.getMinutes()}`.padStart(2, '0')
  return { reminderDate: `${y}-${m}-${d}`, reminderTime: `${hh}:${mm}` }
}

const combineReminderDateTime = (dateKey: string, time: string) => {
  const date = dateKey.trim()
  const timeText = time.trim()
  if (!date || !timeText) return undefined
  const timestamp = new Date(`${date}T${timeText}`).getTime()
  return Number.isFinite(timestamp) ? timestamp : undefined
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

const localizeActivityMessage = (
  message: string,
  t: ReturnType<typeof useI18n>['t'],
) => {
  if (message === '子任务已完成') return t('tasks.drawer.subtaskChecked')
  if (message === '子任务已取消完成') return t('tasks.drawer.subtaskUnchecked')
  if (message.startsWith('Created in Todo')) return t('tasks.drawer.createdIn', { scope: t('tasks.status.todo') })
  if (message.startsWith('Created in Doing')) return t('tasks.drawer.createdIn', { scope: t('tasks.status.doing') })
  if (message.startsWith('Created in Done')) return t('tasks.drawer.createdIn', { scope: t('tasks.status.done') })
  if (message.startsWith('Status changed to Todo')) return t('tasks.drawer.statusChangedToTodo')
  if (message.startsWith('Status changed to Doing')) return t('tasks.drawer.statusChangedToDoing')
  if (message.startsWith('Status changed to Done')) return t('tasks.drawer.statusChangedToDone')
  return message
}

const toReminderMinute = (value: number | null | undefined) =>
  typeof value === 'number' ? Math.floor(value / 60_000) : null

// Compare the editor's values, not incidental changes in the task snapshot
// (activity, linked notes, notification receipts, etc.).
const draftChanges = (draft: TaskItem, base: TaskItem): Partial<TaskItem> => {
  const changes: Partial<TaskItem> = {}
  // The database trims titles. Keep a trailing space in the live input.
  if (draft.title.trim() !== base.title.trim()) changes.title = draft.title
  if ((draft.description ?? '') !== (base.description ?? '')) changes.description = draft.description
  if (draft.priority !== base.priority) changes.priority = draft.priority
  if (draft.isToday !== base.isToday) changes.isToday = draft.isToday
  for (const key of ['dueDate', 'startDate', 'endDate', 'projectId'] as const) {
    if ((draft[key] ?? '') !== (base[key] ?? '')) changes[key] = draft[key]
  }
  // The picker works in minutes. Preserve seconds and snooze state on unrelated edits.
  if (toReminderMinute(draft.reminderAt) !== toReminderMinute(base.reminderAt)) {
    changes.reminderAt = draft.reminderAt
    changes.reminderFiredAt = undefined
    changes.reminderSnoozedUntil = undefined
  }
  if (!equalStringArrays(draft.tags, base.tags)) changes.tags = draft.tags
  if (!equalSubtasks(draft.subtasks, base.subtasks)) changes.subtasks = draft.subtasks
  const ids = (items: TaskItem['attachments']) => (items ?? []).map(item => item.id)
  if (!equalStringArrays(ids(draft.attachments), ids(base.attachments))) changes.attachments = draft.attachments
  return changes
}

const TaskDrawerSession = ({
  beforeLeaveRef,
  open,
  task,
  projects = [],
  onClose,
  onUpdated,
  onDeleted,
  onRequestDelete,
}: TaskDrawerProps) => {
  const { t, language } = useI18n()
  const { requireAuth, isGated } = useAuthGate()
  const { canUse, openUpgradeModal } = usePremiumGate()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<TaskPriority | null>(null)
  const [isToday, setIsToday] = useState(false)
  const [dueDate, setDueDate] = useState('')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [reminderDate, setReminderDate] = useState('')
  const [reminderTime, setReminderTime] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [attachments, setAttachments] = useState<TaskItem['attachments']>([])
  const [tagOptions, setTagOptions] = useState<string[]>(defaultTagOptions)
  const [waitingOnDraft, setWaitingOnDraft] = useState('')
  const [dropReasonDraft, setDropReasonDraft] = useState('')
  const [sourceDraft, setSourceDraft] = useState('')
  const [editingSource, setEditingSource] = useState(false)
  const [tagDraft, setTagDraft] = useState('')
  const [tagPickerOpen, setTagPickerOpen] = useState(false)
  const tagListRef = useRef<HTMLDivElement>(null)
  const [projectId, setProjectId] = useState<string | undefined>(undefined)
  const [subtasks, setSubtasks] = useState<TaskItem['subtasks']>([])
  const [subtaskFilter, setSubtaskFilter] = useState<SubtaskFilter>('todo')
  const [lastId, setLastId] = useState<string | null>(null)
  const [changingStatus, setChangingStatus] = useState(false)
  const [draftState, setDraftState] = useState<'saved' | 'saving' | 'retrying' | 'failed' | 'invalid'>('saved')
  const [offerDiscard, setOfferDiscard] = useState(false)
  const retrying = draftState === 'retrying'
  const isSaving = changingStatus || draftState === 'saving' || retrying
  const [noteState, setNoteState] = useState<NoteSaveState>('saved')
  const noteRevision = useRef(0)
  const trackNoteState = useCallback((state: NoteSaveState) => {
    if (state === 'saving') noteRevision.current++
    setNoteState(state)
  }, [])
  const flushNotes = useRef<(() => Promise<boolean>) | null>(null)
  const toast = useToast()
  const deleteTasks = useTaskDeletion()
  const taskSnapshotRef = useRef<TaskItem | null>(null)
  const bodyOverflowRef = useRef<string>('')
  const panelRef = useRef<HTMLDivElement | null>(null)
  const [panelWidth, setPanelWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return 1280
    const raw = window.localStorage.getItem(TASK_DRAWER_WIDTH_STORAGE_KEY)
    const stored = raw === null ? NaN : Number(raw)
    const fallback = Number.isFinite(stored) ? stored : 1280
    const viewportMax = Math.max(TASK_DRAWER_MIN_WIDTH, window.innerWidth - 48)
    return clamp(fallback, TASK_DRAWER_MIN_WIDTH, Math.min(TASK_DRAWER_MAX_WIDTH, viewportMax))
  })
  const [leftRatio, setLeftRatio] = useState<number>(() => {
    if (typeof window === 'undefined') return 0.7
    const raw = window.localStorage.getItem(TASK_DRAWER_SPLIT_STORAGE_KEY)
    const stored = raw === null ? NaN : Number(raw)
    const fallback = Number.isFinite(stored) ? stored : 0.7
    return clamp(fallback, TASK_DRAWER_MIN_LEFT_RATIO, TASK_DRAWER_MAX_LEFT_RATIO)
  })

  useEffect(() => {
    if (!task) return
    taskSnapshotRef.current = task
  }, [task])

  const currentTask = task ?? taskSnapshotRef.current

  const baselineRef = useRef<TaskItem | null>(null)
  const lastDraftSource = useRef<TaskItem | null>(null)
  const directPatchRef = useRef<Partial<TaskItem>>({})
  const queuedDraftRef = useRef<TaskItem | null>(null)
  const activeWrite = useRef<Promise<boolean> | null>(null)
  const editingField = useRef<keyof TaskItem | null>(null)
  const [editingDirect, setEditingDirect] = useState(false)
  const editDirectField = (field: keyof TaskItem | null) => {
    editingField.current = field
    setEditingDirect(field !== null)
  }
  const visit = useRef(0)
  const draftRef = useRef<TaskItem | null>(null)

  useEffect(() => {
    if (!open && !activeWrite.current) setLastId(null)
    const current = visit.current
    return () => { visit.current = current + 1 }
  }, [open])

  useEffect(() => {
    if (!open || !task || task.id === lastId) return
    editDirectField(null)
    queuedDraftRef.current = null
    directPatchRef.current = {}
    setDraftState('saved')
    setOfferDiscard(false)
    setLastId(task.id)
    setTitle(task.title)
    setWaitingOnDraft(task.waitingOn ?? '')
    setDropReasonDraft(task.dropReason ?? '')
    setSourceDraft(task.sourceUrl ?? '')
    setEditingSource(false)
    setDescription(task.description ?? '')
    setPriority(task.priority ?? null)
    setIsToday(task.isToday === true)
    setDueDate(task.dueDate ?? '')
    setStartDate(task.startDate ?? '')
    setEndDate(task.endDate ?? '')
    const reminderParts = getReminderDateParts(task.reminderAt)
    setReminderDate(reminderParts.reminderDate)
    setReminderTime(reminderParts.reminderTime)
    setTags(task.tags)
    setAttachments(task.attachments ?? [])
    setTagOptions(() => {
      const map = new Map<string, string>()
      defaultTagOptions.forEach((tagName) => map.set(tagName.toLowerCase(), tagName))
      task.tags.forEach((tagName) => map.set(tagName.toLowerCase(), tagName))
      return Array.from(map.values())
    })
    setTagDraft('')
    setProjectId(task.projectId ?? undefined)
    setSubtasks(task.subtasks)
    setSubtaskFilter('todo')
    baselineRef.current = lastDraftSource.current = task
  }, [open, task, lastId])

  const buildDraft = useCallback((sourceTask: TaskItem | null) => {
    if (!sourceTask) return null
    return {
      ...sourceTask,
      title,
      description,
      priority,
      isToday,
      dueDate: dueDate || undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      reminderAt: combineReminderDateTime(reminderDate, reminderTime),
      projectId,
      tags,
      subtasks,
      attachments,
    }
  }, [attachments, description, dueDate, endDate, isToday, priority, projectId, reminderDate, reminderTime, startDate, subtasks, tags, title])

  const isDraftDirty = useCallback((draft: TaskItem) => {
    const base = baselineRef.current
    return base?.id === draft.id && Object.keys(draftChanges(draft, base)).length > 0
  }, [])

  // One promise covers the active write and any newer edits. Closing must
  // await the last revision, including fields committed separately on blur.
  const saveDraft = (draft: TaskItem): Promise<boolean> => {
    if (isGated) return Promise.resolve(false)
    queuedDraftRef.current = draft
    if (activeWrite.current) return activeWrite.current
    const drain = async () => {
      while (queuedDraftRef.current) {
        const nextDraft = queuedDraftRef.current
        queuedDraftRef.current = null
        const base = baselineRef.current
        if (base?.id !== draft.id || nextDraft.id !== draft.id) return false
        const directPatch = directPatchRef.current
        const changes = { ...draftChanges(nextDraft, base), ...directPatch }
        if (!Object.keys(changes).length) break
        if (nextDraft.startDate && nextDraft.endDate && nextDraft.endDate < nextDraft.startDate) {
          setDraftState('invalid')
          return false
        }

        try {
          const next = await tasksRepo.updateFields(draft.id, changes)
          const latest = baselineRef.current
          if (latest?.id !== draft.id) return false
          const remainingPatch = { ...directPatchRef.current }
          for (const key of Object.keys(directPatch) as Array<keyof TaskItem>) {
            if (remainingPatch[key] === directPatch[key]) delete remainingPatch[key]
          }
          directPatchRef.current = remainingPatch
          emitTasksChanged('task-drawer:update')
          // A newer snapshot may have arrived. Acknowledge only our fields.
          baselineRef.current = { ...latest, ...changes }
          onUpdated(latest === base ? next : { ...next, ...latest, ...changes, updatedAt: Math.max(latest.updatedAt, next.updatedAt) })
        } catch {
          if (baselineRef.current?.id === draft.id) setDraftState('failed')
          return false
        }
      }
      setDraftState('saved')
      setOfferDiscard(false)
      return true
    }

    setDraftState(state => state === 'failed' ? 'retrying' : 'saving')
    const pending = drain().finally(() => {
      if (activeWrite.current === pending) activeWrite.current = null
    })
    activeWrite.current = pending
    return pending
  }

  const flushSave = () => {
    if (activeWrite.current) return activeWrite.current
    const draft = draftRef.current
    if (!task || task.id !== lastId || draft?.id !== task.id) return Promise.resolve(true)
    if (!isDraftDirty(draft) && !Object.keys(directPatchRef.current).length) return Promise.resolve(true)
    return saveDraft(draft)
  }

  // Only a change to the draft should trigger autosave. A failed write must
  // not start a retry loop when the error UI or a parent callback changes.
  const scheduleSave = useEffectEvent((draft: TaskItem | null) => {
    draftRef.current = draft
    if (!open || !task || task.id !== lastId || !draft) return
    if (activeWrite.current) {
      queuedDraftRef.current = draft
    } else if (isDraftDirty(draft)) {
      void saveDraft(draft)
    } else if (!Object.keys(directPatchRef.current).length) {
      setDraftState('saved')
      setOfferDiscard(false)
    }
  })

  useEffect(() => {
    let draft: TaskItem | null = buildDraft(task)
    const base = baselineRef.current
    if (task && task.id === lastId && draft && base && task !== lastDraftSource.current) {
      // Also rebase the queued edit while another write is in flight.
      const local = draftChanges(draft, base)
      const incoming = draftChanges(task, base)
      lastDraftSource.current = baselineRef.current = task
      draft = { ...task, ...local }
      if ('title' in incoming && !('title' in local)) setTitle(task.title)
      if ('description' in incoming && !('description' in local)) setDescription(task.description ?? '')
      if ('isToday' in incoming && !('isToday' in local)) setIsToday(task.isToday)
      if ('priority' in incoming && !('priority' in local)) setPriority(task.priority)
      if ('projectId' in incoming && !('projectId' in local)) setProjectId(task.projectId)
      if ('tags' in incoming && !('tags' in local)) setTags(task.tags)
      if ('subtasks' in incoming && !('subtasks' in local)) setSubtasks(task.subtasks)
      if ('attachments' in incoming && !('attachments' in local)) setAttachments(task.attachments ?? [])
      if ('dueDate' in incoming && !('dueDate' in local)) setDueDate(task.dueDate ?? '')
      if ('startDate' in incoming && !('startDate' in local)) setStartDate(task.startDate ?? '')
      if ('endDate' in incoming && !('endDate' in local)) setEndDate(task.endDate ?? '')
      if ('reminderAt' in incoming && !('reminderAt' in local)) {
        const parts = getReminderDateParts(task.reminderAt)
        setReminderDate(parts.reminderDate)
        setReminderTime(parts.reminderTime)
      }
    }
    scheduleSave(draft)
  }, [buildDraft, lastId, task])

  const saveOnUnmount = useEffectEvent(() => { void flushSave() })
  useEffect(() => () => saveOnUnmount(), [])

  useEffect(() => {
    if (!open) return
    bodyOverflowRef.current = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = bodyOverflowRef.current
    }
  }, [open])

  useEffect(() => {
    if (typeof window === 'undefined') return
    window.localStorage.setItem(TASK_DRAWER_WIDTH_STORAGE_KEY, String(panelWidth))
  }, [panelWidth])

  useEffect(() => {
    if (typeof window === 'undefined') return
    window.localStorage.setItem(TASK_DRAWER_SPLIT_STORAGE_KEY, String(leftRatio))
  }, [leftRatio])

  useEffect(() => {
    if (!open || typeof window === 'undefined') return
    const onResize = () => {
      const viewportMax = Math.max(TASK_DRAWER_MIN_WIDTH, window.innerWidth - 48)
      setPanelWidth((prev) => clamp(prev, TASK_DRAWER_MIN_WIDTH, Math.min(TASK_DRAWER_MAX_WIDTH, viewportMax)))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [open])

  const primaryPaneId = useId()
  const stopResize = useRef<(() => void) | null>(null)
  useEffect(() => () => stopResize.current?.(), [open])

  const trackResize = (event: React.PointerEvent, cursor: string, move: (event: PointerEvent) => void) => {
    if (!open || event.button !== 0) return
    event.preventDefault()
    stopResize.current?.()
    const { userSelect, cursor: previousCursor } = document.body.style
    document.body.style.userSelect = 'none'
    document.body.style.cursor = cursor
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const finish = () => {
      controller.abort()
      document.body.style.userSelect = userSelect
      document.body.style.cursor = previousCursor
      stopResize.current = null
    }
    stopResize.current = finish
    window.addEventListener('pointermove', (next) => {
      if (next.pointerId === event.pointerId) move(next)
    }, options)
    window.addEventListener('pointerup', finish, options)
    window.addEventListener('pointercancel', finish, options)
    window.addEventListener('blur', finish, options)
  }

  const beginWidthResize = (event: React.PointerEvent, edge: 'left' | 'right') => {
    const startX = event.clientX
    const startWidth = panelRef.current?.getBoundingClientRect().width ?? panelWidth
    const viewportMax = Math.max(TASK_DRAWER_MIN_WIDTH, window.innerWidth - 48)
    const maxWidth = Math.min(TASK_DRAWER_MAX_WIDTH, viewportMax)
    const multiplier = edge === 'right' ? 1 : -1
    trackResize(event, 'ew-resize', (moveEvent) => {
      const delta = (moveEvent.clientX - startX) * multiplier
      setPanelWidth(clamp(startWidth + delta, TASK_DRAWER_MIN_WIDTH, maxWidth))
    })
  }

  const beginSplitResize = (event: React.PointerEvent) => {
    const panelRect = panelRef.current?.getBoundingClientRect()
    if (!panelRect || panelRect.width <= 0) return
    trackResize(event, 'col-resize', (moveEvent) => {
      const next = (moveEvent.clientX - panelRect.left) / panelRect.width
      setLeftRatio(clamp(next, TASK_DRAWER_MIN_LEFT_RATIO, TASK_DRAWER_MAX_LEFT_RATIO))
    })
  }

  const toggleSplitPreset = useCallback(() => {
    setLeftRatio((prev) => {
      const distanceToA = Math.abs(prev - TASK_DRAWER_TOGGLE_RATIO_A)
      const distanceToB = Math.abs(prev - TASK_DRAWER_TOGGLE_RATIO_B)
      return distanceToA <= distanceToB ? TASK_DRAWER_TOGGLE_RATIO_B : TASK_DRAWER_TOGGLE_RATIO_A
    })
  }, [])

  const resizeWithKeyboard = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 0.05 : 0.01
    switch (event.key) {
      case 'ArrowLeft':
        setLeftRatio((prev) => Math.max(TASK_DRAWER_MIN_LEFT_RATIO, prev - step))
        break
      case 'ArrowRight':
        setLeftRatio((prev) => Math.min(TASK_DRAWER_MAX_LEFT_RATIO, prev + step))
        break
      case 'Home':
        setLeftRatio(TASK_DRAWER_MIN_LEFT_RATIO)
        break
      case 'End':
        setLeftRatio(TASK_DRAWER_MAX_LEFT_RATIO)
        break
      case 'Enter':
      case ' ':
        toggleSplitPreset()
        break
      default:
        return
    }
    event.preventDefault()
  }

  const beforeLeave = async () => {
    const started = visit.current
    const notesAtRequest = noteRevision.current
    const focused = document.activeElement
    if (focused instanceof HTMLInputElement && panelRef.current?.contains(focused)) focused.blur()
    if (flushNotes.current && !await flushNotes.current()) return false
    if (started !== visit.current) return false
    // A task write can outlast another keystroke in the linked editor.
    // New input supersedes the original close or navigation request.
    return await flushSave() && started === visit.current && notesAtRequest === noteRevision.current
  }

  useImperativeHandle(beforeLeaveRef, () => beforeLeave)

  // A cross-page navigation unmounts the workspace before its URL effect
  // can run. Keep a pending or failed draft here until its final write settles.
  const exit = useEditorExit(open && (editingDirect || draftState !== 'saved' || noteState !== 'saved'))
  const requestedKey = exit?.requestedKey
  const flushForExit = useEffectEvent(beforeLeave)
  const keepDraft = useEffectEvent(() => exit?.stay())
  useEffect(() => {
    if (!requestedKey) return
    let cancelled = false
    void flushForExit().then(saved => {
      if (!saved && !cancelled) keepDraft()
    })
    return () => { cancelled = true }
  }, [requestedKey])

  const requestClose = async () => {
    const started = visit.current
    if (await beforeLeave()) onClose()
    else if (started === visit.current) setOfferDiscard(true)
  }

  const discardAndClose = async () => {
    const started = visit.current
    if (activeWrite.current || (flushNotes.current && !await flushNotes.current())) return
    if (activeWrite.current || visit.current !== started) return
    directPatchRef.current = {}
    queuedDraftRef.current = null
    draftRef.current = null
    onClose()
  }

  // The focus shortcut navigates, so it only exists inside the app's router.
  const canLaunchFocus = useInRouterContext()
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  useEffect(() => {
    setConfirmingDelete(false)
  }, [currentTask?.id, open])

  const handleStatusChange = async (status: TaskItem['status']) => {
    if (!currentTask) return
    const taskId = currentTask.id
    const previousStatus = currentTask.status
    setChangingStatus(true)
    try {
      const updated = await tasksRepo.updateStatus(taskId, status)
      if (updated) {
        emitTasksChanged('task-drawer:update-status')
        playTaskStatusSound(previousStatus, updated.status)
        onUpdated(updated)
        if (status === 'done' && previousStatus !== 'done') {
          toast.push({
            message: t('tasks.completedToast', { title: updated.title }),
            variant: 'success',
            actionLabel: t('tasks.undo'),
            onAction: () => {
              void tasksRepo.list().then((tasks) => {
                if (tasks.find((task) => task.id === taskId)?.status !== 'done') return
                void tasksRepo.updateStatus(taskId, previousStatus).then((reverted) => {
                  if (!reverted) return
                  emitTasksChanged('task-drawer:undo-complete')
                  playInteractionSound('undo')
                  onUpdated(reverted)
                })
              })
            },
          })
        }
      }
    } catch {
      toast.push({ variant: 'error', title: t('tasks.drawer.updateFailed'), message: t('tasks.drawer.retryHint') })
    } finally {
      setChangingStatus(false)
    }
  }

  // A repeating task that doesn't apply this time (a holiday week's report): dropped with a reason
  // that says so, so it stays out of the completion count, and the next one comes as usual.
  const handleSkipOccurrence = async () => {
    if (!currentTask?.recurrence) return
    const taskId = currentTask.id
    const previousStatus = currentTask.status
    const nextDue = buildNextOccurrence(currentTask)?.dueDate
    setChangingStatus(true)
    try {
      const dropped = await tasksRepo.updateStatus(taskId, 'dropped')
      if (!dropped) return
      const updated = (await tasksRepo.update({ ...dropped, dropReason: t('tasks.recurrence.skipReason') })) ?? dropped
      emitTasksChanged('task-drawer:skip-occurrence')
      onUpdated(updated)
      toast.push({
        message: nextDue
          ? t('tasks.recurrence.skippedToast', { date: formatTaskDate(nextDue) ?? nextDue })
          : t('tasks.recurrence.skippedToastNoDate'),
        actionLabel: t('tasks.undo'),
        onAction: () => {
          void tasksRepo.updateStatus(taskId, previousStatus).then((reverted) => {
            if (!reverted) return
            emitTasksChanged('task-drawer:undo-skip')
            onUpdated(reverted)
          })
        },
      })
    } catch {
      toast.push({ variant: 'error', title: t('tasks.drawer.updateFailed'), message: t('tasks.drawer.retryHint') })
    } finally {
      setChangingStatus(false)
    }
  }

  // Fields that live on the task itself rather than in the draft (they can also change from a
  // status change, e.g. finishing a repeating task hands its rule to the next one). Saved at once,
  // together with any pending draft edits.
  const commitDirect = (patch: Partial<TaskItem>) => {
    const base = draftRef.current ?? buildDraft(task)
    if (!base) return
    directPatchRef.current = { ...directPatchRef.current, ...patch }
    return saveDraft(base)
  }

  const [statusMenuOpen, setStatusMenuOpen] = useState(false)
  const statusTrigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (editingField.current !== 'waitingOn' && !('waitingOn' in directPatchRef.current)) setWaitingOnDraft(currentTask?.waitingOn ?? '')
  }, [currentTask?.id, currentTask?.waitingOn])
  useEffect(() => {
    if (editingField.current !== 'dropReason' && !('dropReason' in directPatchRef.current)) setDropReasonDraft(currentTask?.dropReason ?? '')
  }, [currentTask?.id, currentTask?.dropReason])
  const commitWaitingOn = () => {
    editDirectField(null)
    const next = waitingOnDraft.trim()
    const current = 'waitingOn' in directPatchRef.current ? directPatchRef.current.waitingOn : currentTask?.waitingOn
    if (next !== (current ?? '')) commitDirect({ waitingOn: next || undefined })
  }
  const commitDropReason = () => {
    editDirectField(null)
    const next = dropReasonDraft.trim()
    const current = 'dropReason' in directPatchRef.current ? directPatchRef.current.dropReason : currentTask?.dropReason
    if (next !== (current ?? '')) commitDirect({ dropReason: next || undefined })
  }

  // A follow-up went out: logged in the progress history, the chase date moved three workdays on.
  const handleChase = async () => {
    if (!currentTask) return
    const chased = withChase(currentTask, t('tasks.chase.logEntry', { date: formatTaskDate(new Date().toLocaleDateString('en-CA')) ?? '' }), Date.now(), workStartMinutes())
    // The date and reminder fields are editor state; move them too, or the next autosave puts the old ones back.
    setDueDate(chased.dueDate ?? '')
    const reminderParts = getReminderDateParts(chased.reminderAt)
    setReminderDate(reminderParts.reminderDate)
    setReminderTime(reminderParts.reminderTime)
    const saved = await commitDirect({ chasedAt: chased.chasedAt, dueDate: chased.dueDate, reminderAt: chased.reminderAt, reminderFiredAt: undefined, reminderSnoozedUntil: undefined, progressHistory: chased.progressHistory })
    if (saved) toast.push({ message: t('tasks.chase.toast', { date: formatTaskDate(chased.dueDate!) ?? chased.dueDate! }) })
  }

  useEffect(() => {
    if (editingField.current === 'sourceUrl' || 'sourceUrl' in directPatchRef.current) return
    setSourceDraft(currentTask?.sourceUrl ?? '')
    setEditingSource(false)
  }, [currentTask?.id, currentTask?.sourceUrl])
  const commitSource = () => {
    editDirectField(null)
    setEditingSource(false)
    const next = sourceDraft.trim()
    const current = 'sourceUrl' in directPatchRef.current ? directPatchRef.current.sourceUrl : currentTask?.sourceUrl
    if (next === (current ?? '')) return
    const safe = safeSourceUrl(next)
    if (next && !safe) {
      toast.push({ variant: 'error', message: t('tasks.source.invalid') })
      setSourceDraft(current ?? '')
      return
    }
    void commitDirect({ sourceUrl: safe })?.then(saved => {
      if (!saved && !editingField.current) setEditingSource(true)
    })
  }

  const handleRecurrenceChange = (value: string) => {
    if (value === 'none') {
      commitDirect({ recurrence: undefined })
      return
    }
    // Keep an explicit date. Otherwise use the first valid day on or after today.
    const today = toDateKey()
    const recurrence = recurrenceFromOption(value, dueDate || today)
    if (!recurrence) return
    const anchor = dueDate || nextRecurrenceDate(recurrence, today, addDaysToKey(today, -1))
    if (!dueDate) setDueDate(anchor)
    commitDirect({ dueDate: anchor, recurrence })
  }

  const handleDueDateChange = (date: string | null | undefined) => {
    const next = date ?? ''
    setDueDate(next)
    // Moving the date of a monthly/yearly series moves the day it lands on, too.
    const rule = currentTask?.recurrence
    if (next && rule && (rule.frequency === 'monthly' || rule.frequency === 'yearly')) {
      commitDirect({ dueDate: next, recurrence: { ...rule, monthDay: Number(next.slice(8, 10)) } })
    }
  }

  const handleDelete = async () => {
    if (!currentTask || !await beforeLeave()) return
    if (onRequestDelete) {
      onRequestDelete(currentTask)
      onClose()
      return
    }
    // No board-level dialog to hand off to (calendar, project pages): confirm in the topbar.
    if (!confirmingDelete) {
      setConfirmingDelete(true)
      return
    }
    setConfirmingDelete(false)
    await deleteTasks([currentTask], 'task-drawer')
    onDeleted(currentTask.id)
    onClose()
  }

  const guardSubtasks = useCallback(() => {
    if (canUse('tasks.subtasks').allowed) return true
    openUpgradeModal('button', 'tasks.subtasks')
    return false
  }, [canUse, openUpgradeModal])

  const subtaskComposer = useAddInputComposer({
    onSubmit: async (subtaskTitle) => {
      if (!guardSubtasks()) return
      setSubtasks((prev) => [...prev, { id: createId(), title: subtaskTitle, done: false }])
    },
  })

  const activityLogs = useMemo(() => (currentTask?.activityLogs ?? []).slice().sort((a, b) => b.createdAt - a.createdAt), [currentTask?.activityLogs])
  const sortedSubtasks = useMemo(() => subtasks.slice().sort((a, b) => Number(a.done) - Number(b.done)), [subtasks])
  const subtasksLocked = !canUse('tasks.subtasks').allowed
  const visibleSubtasks = useMemo(
    () =>
      sortedSubtasks.filter((subtask) => {
        if (subtaskFilter === 'todo') return !subtask.done
        if (subtaskFilter === 'done') return subtask.done
        return true
      }),
    [sortedSubtasks, subtaskFilter],
  )
  const statusConfig = (currentTask && TASK_STATUS_CONFIG[currentTask.status]) || TASK_STATUS_CONFIG.todo
  const waitingDays = currentTask ? getTaskWaitingDays(currentTask) : null
  const recurrenceValue = recurrenceOptionValue(currentTask?.recurrence)
  const recurrenceOptions = recurrenceValue !== 'none' && !RECURRENCE_PRESETS.includes(recurrenceValue)
    ? [...RECURRENCE_PRESETS, recurrenceValue]
    : RECURRENCE_PRESETS
  const priorityConfig = TASK_PRIORITY_CONFIG[priority ?? 'none']
  // Human-readable reminder chip in the app language (it used to print a raw
  // UTC ISO string like 2026-09-24T10:50:00.000Z).
  const reminderLabel = useMemo(() => {
    const reminderAt = combineReminderDateTime(reminderDate, reminderTime)
    if (!reminderAt) return null
    return new Date(reminderAt).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }, [language, reminderDate, reminderTime])

  const toggleTag = (tagName: string) => {
    setTags((prev) => {
      const exists = prev.some((item) => item.toLowerCase() === tagName.toLowerCase())
      if (exists) return prev.filter((item) => item.toLowerCase() !== tagName.toLowerCase())
      return [...prev, tagName]
    })
  }

  // Keep a newly added tag visible without scrolling the drawer or moving focus.
  useEffect(() => {
    const list = tagListRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [tagOptions])

  const addCustomTag = () => {
    const next = tagDraft.trim()
    if (!next) return
    const optionExists = tagOptions.some((item) => item.toLowerCase() === next.toLowerCase())
    const normalized = optionExists ? tagOptions.find((item) => item.toLowerCase() === next.toLowerCase()) ?? next : next
    if (!optionExists) setTagOptions((prev) => [...prev, normalized])
    setTags((prev) => {
      const selected = prev.some((item) => item.toLowerCase() === normalized.toLowerCase())
      if (selected) return prev
      return [...prev, normalized]
    })
    setTagDraft('')
  }

  const doneCount = subtasks.filter((s) => s.done).length
  const allDone = subtasks.length > 0 && doneCount === subtasks.length

  return (
    <Dialog
      open={open}
      title=""
      onClose={requestClose}
      panelClassName="task-drawer-panel task-detail-theme task-detail-workspace !h-[calc((100vh-40px)/var(--overlay-scale,1))] !max-h-none rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] shadow-[var(--shadow-card-lg)]"
      panelStyle={{ width: `calc(${panelWidth}px / var(--overlay-scale, 1))`, maxWidth: 'calc((100vw - 48px) / var(--overlay-scale, 1))' }}
      contentClassName="!h-full !p-0"
    >
      {currentTask ? (
        <div ref={panelRef} className="task-drawer-shell task-detail-shell relative flex h-full min-h-0 flex-col overflow-hidden">
          {/* Edge resize handles */}
          <div className="absolute inset-y-0 left-0 z-20 w-3 cursor-ew-resize" onPointerDown={(event) => beginWidthResize(event, 'left')} />
          <div className="absolute inset-y-0 right-0 z-20 w-3 cursor-ew-resize" onPointerDown={(event) => beginWidthResize(event, 'right')} />
          <div className="absolute bottom-1 right-1 z-20 h-4 w-4 cursor-ew-resize" onPointerDown={(event) => beginWidthResize(event, 'right')} />

          {/* ─── TOPBAR ─── */}
          <div className="task-detail-topbar flex items-center justify-between gap-3 border-b border-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] px-5 py-3.5">
            <div className="task-detail-topbar__state flex min-w-0 items-center gap-2.5">
              <span
                className={cn(
                  'h-2 w-2 shrink-0 rounded-full ring-2 ring-offset-1 ring-offset-[color:var(--bg)]',
                  priorityConfig.dot,
                  priority === 'high' ? 'ring-[color-mix(in_srgb,var(--tone-urgent)_40%,transparent)]' :
                  priority === 'medium' ? 'ring-[color-mix(in_srgb,var(--tone-warn)_40%,transparent)]' :
                  priority === 'low' ? 'ring-rule-strong' : 'ring-transparent',
                )}
              />
              <span role="status" className="inline-flex items-center gap-1 text-meta font-medium text-[color:var(--text-secondary)]">
                {draftState === 'failed' || draftState === 'invalid' || noteState === 'failed' ? <span className="text-tone-urgent">{t('tasks.drawer.saveFailed')}</span> : isSaving || noteState === 'saving' || noteState === 'retrying'
                  ? <>{!retrying && noteState !== 'retrying' && <LoaderCircle aria-hidden className="h-3 w-3 animate-spin" />}{t('modules.note.saveState.saving')}</>
                  : <><Check aria-hidden className="fg-check h-3 w-3 text-tone-done" />{t('tasks.status.saved')}</>}
              </span>
            </div>

            <div className="task-detail-topbar__controls flex items-center gap-1.5">
              {confirmingDelete ? (
                <div className="flex items-center gap-1.5" role="group" aria-label={t('tasks.deleteTitle')}>
                  <span className="max-w-[260px] truncate text-meta font-medium text-tone-urgent">
                    {t('tasks.deleteConfirm', { title: currentTask.title })}
                  </span>
                  <Button variant="outline" size="sm" className="h-8 rounded-full px-3 text-meta" onClick={() => setConfirmingDelete(false)}>
                    {t('tasks.cancel')}
                  </Button>
                  <Button variant="destructive" size="sm" className="h-8 rounded-full px-3 text-meta" onClick={() => void handleDelete()}>
                    {t('tasks.delete')}
                  </Button>
                </div>
              ) : null}
              <div className={cn('task-detail-actions flex items-center gap-1.5', confirmingDelete && 'hidden')}>
                {canLaunchFocus ? <><RoutedTaskReturn taskId={currentTask.id} beforeLeave={beforeLeave} /><CrmTaskLink taskId={currentTask.id} /></> : null}
                {canLaunchFocus && currentTask.status !== 'done' && currentTask.status !== 'dropped' ? (
                  <FocusOnTaskButton
                    taskId={currentTask.id}
                    className="border-[color-mix(in_srgb,var(--text-primary)_15%,transparent)] hover:border-[color-mix(in_srgb,var(--text-primary)_25%,transparent)] hover:bg-[color:var(--surface-hover)]"
                    beforeLaunch={beforeLeave}
                    onLaunch={() => {
                      // Focusing on a task means working on it.
                      if (currentTask.status === 'todo') void handleStatusChange('doing')
                    }}
                  />
                ) : null}
                {currentTask.status === 'todo' ? (
                  <Button variant="outline" size="sm" className={OUTLINE_PILL} onClick={() => void handleStatusChange('doing')} disabled={isSaving}>
                    <Target className="mr-1.5 h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{language === 'zh' ? '移至进行中' : 'Move to in progress'}</span>
                    <span className="sm:hidden">{t('tasks.action.start')}</span>
                  </Button>
                ) : null}
                {currentTask.status === 'waiting' ? (
                  <Button variant="outline" size="sm" className={OUTLINE_PILL} onClick={() => void handleStatusChange('doing')} disabled={isSaving}>
                    <Play className="mr-1.5 h-3.5 w-3.5" />
                    {t('tasks.status.resume')}
                  </Button>
                ) : null}
                {currentTask.status === 'todo' || currentTask.status === 'doing' || currentTask.status === 'waiting' || currentTask.status === 'verify' ? (
                  <Button size="sm" className={CTA_PILL} onClick={() => void handleStatusChange('done')} disabled={isSaving}>
                    <Check className="mr-1.5 h-3.5 w-3.5" />
                    {currentTask.status === 'verify' ? t('tasks.status.verified') : t('tasks.action.done')}
                  </Button>
                ) : null}
                {currentTask.status === 'done' || currentTask.status === 'dropped' ? (
                  <Button variant="outline" size="sm" className={OUTLINE_PILL} onClick={() => void handleStatusChange('todo')} disabled={isSaving}>
                    <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                    {currentTask.status === 'dropped' ? t('tasks.status.restore') : t('tasks.status.reopen')}
                  </Button>
                ) : null}
                <DropdownMenu.Root
                  modal={false}
                  open={statusMenuOpen}
                  onOpenChange={(next) => {
                    if (!next || !isSaving) setStatusMenuOpen(next)
                  }}
                >
                  {/* Keep the focus target mounted and focusable while a status change is saving. */}
                  <DropdownMenu.Trigger asChild>
                    <Button ref={statusTrigger} variant="ghost" size="icon" aria-label={t('tasks.status.more')} title={t('tasks.status.more')}
                      className="h-8 w-8 rounded-full text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)]"
                      aria-disabled={isSaving}>
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </Button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content
                      className="task-status-menu fg-popover"
                      aria-label={t('tasks.status.more')}
                      align="end" sideOffset={6} collisionPadding={8} loop
                      onKeyDownCapture={(event) => {
                        if (event.key !== 'Tab') return
                        // Continue in the drawer's tab order from the trigger, outside the portal.
                        event.stopPropagation()
                        statusTrigger.current?.focus()
                        setStatusMenuOpen(false)
                      }}
                    >
                      {STATUS_MENU.filter((item) => item.status !== currentTask.status).map((item) => (
                        <DropdownMenu.Item key={item.status} onSelect={() => void handleStatusChange(item.status)}>
                          <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', TASK_STATUS_CONFIG[item.status].dot)} aria-hidden />
                          {t(item.labelKey)}
                        </DropdownMenu.Item>
                      ))}
                      {currentTask.recurrence && currentTask.status !== 'done' && currentTask.status !== 'dropped' ? (
                        <DropdownMenu.Item onSelect={() => void handleSkipOccurrence()}>
                          <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', TASK_STATUS_CONFIG.dropped.dot)} aria-hidden />
                          {t('tasks.recurrence.skip')}
                        </DropdownMenu.Item>
                      ) : null}
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              </div>
              <Button aria-label={t('tasks.card.delete')} variant="ghost" size="icon"
                className="h-8 w-8 rounded-full text-[color:var(--text-secondary)] transition-colors hover:bg-tone-urgent-wash hover:text-tone-urgent"
                onClick={() => requireAuth(() => { void handleDelete() })} disabled={isSaving}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
              <Button autoFocus aria-label={t('common.close')} variant="ghost" size="icon"
                className="h-8 w-8 rounded-full text-[color:var(--text-secondary)] transition-colors hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)]"
                onClick={requestClose}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          {(draftState === 'failed' || retrying || draftState === 'invalid') && (
            <div className="task-detail-save-error flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-meta" role="alert">
              <span className="min-w-0 flex-auto">
                {draftState === 'invalid' ? t('tasks.drawer.endDateError') : t('tasks.drawer.saveFailedHint')}
              </span>
              <div className="ml-auto flex shrink-0 items-center gap-2">
                {offerDiscard && (
                  <Button variant="ghost" size="sm" disabled={retrying} onClick={() => void discardAndClose()}>
                    {language === 'zh' ? '不保存并关闭' : 'Close without saving'}
                  </Button>
                )}
                {draftState !== 'invalid' && (
                  <Button size="sm" aria-busy={retrying} aria-disabled={retrying} onClick={() => {
                    if (!retrying) void flushSave()
                  }}>{t('tasks.flow.retry')}</Button>
                )}
              </div>
            </div>
          )}

          {/* ─── SPLIT LAYOUT ─── */}
          <div
            className="task-detail-layout grid min-h-0 flex-1"
            style={{ gridTemplateColumns: `minmax(0, ${leftRatio}fr) 10px minmax(0, ${1 - leftRatio}fr)` }}
          >

            {/* ════ LEFT PANE ════ */}
            <ScrollArea id={primaryPaneId} className="task-detail-pane task-detail-pane--left min-h-0 min-w-0">
              <div className="task-detail-column min-w-0 space-y-5 px-6 py-6">

                {/* ── HERO CARD ── */}
                <div
                  className="task-detail-card task-detail-card--hero tdv2-section-enter relative overflow-hidden rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] p-7 shadow-[var(--shadow-card-lg)]"
                  style={{ animationDelay: '0ms' }}
                >

                  <div className="pl-3">
                    <Textarea
                      rows={2}
                      value={title}
                      onChange={(event) => setTitle(event.target.value.replace(/\r?\n/g, ' '))}
                      className="task-detail-title-input h-auto border-0 bg-transparent px-0 py-0 text-[30px] font-bold leading-[1.15] tracking-[-0.04em] text-[color:var(--text-primary)] shadow-none focus-visible:ring-0"
                      placeholder={t('tasks.drawer.title')}
                    />
                    <div className="mt-3 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-meta font-medium text-[color:var(--text-secondary)]">
                      <span className="inline-flex items-center gap-1.5">
                        <CalendarDays className="h-3 w-3" />
                        {t('tasks.drawer.created')} {formatTaskDateTime(currentTask.createdAt)}
                      </span>
                      <span className="h-[3px] w-[3px] rounded-full bg-[color:var(--text-secondary)] opacity-30" />
                      <span className="inline-flex items-center gap-1.5">
                        <Clock3 className="h-3 w-3" />
                        {t('tasks.drawer.updated')} {formatTaskDateTime(currentTask.updatedAt)}
                      </span>
                      {currentTask.pinned ? (
                        <>
                          <span className="h-[3px] w-[3px] rounded-full bg-[color:var(--text-secondary)] opacity-30" />
                          <span className="inline-flex items-center gap-1 text-tone-warn">
                            <Pin className="h-3 w-3 fill-current" />
                            {t('tasks.drawer.pinned')}
                          </span>
                        </>
                      ) : null}
                    </div>

                    {/* Status · Priority selector · Reminder inline row */}
                    <div className="mt-5 flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className={cn('task-detail-status-badge rounded-full border px-2.5 py-0.5 text-meta font-semibold', statusConfig.badge)}>
                        <span className={cn('mr-1.5 h-1.5 w-1.5 rounded-full', statusConfig.dot)} />
                        {t(statusConfig.labelKey)}
                      </Badge>

                      <ShadcnSelect value={priority ?? '__none'} onValueChange={(value) => setPriority(value === '__none' ? null : (value as TaskPriority))}>
                        <SelectTrigger
                          aria-label={t('tasks.drawer.priority')}
                          className={cn(
                            'task-detail-select-trigger tdv2-priority-select h-7 w-auto min-w-0 gap-1.5 rounded-full border px-3 text-meta font-semibold transition-colors',
                            priority === 'high' && 'border-[color-mix(in_srgb,var(--tone-urgent)_35%,transparent)] bg-tone-urgent-wash text-tone-urgent hover:bg-tone-urgent-wash',
                            priority === 'medium' && 'border-[color-mix(in_srgb,var(--tone-warn)_35%,transparent)] bg-tone-warn-wash text-tone-warn hover:bg-tone-warn-wash',
                            priority === 'low' && 'border-rule-strong bg-paper-sunken text-ink-3 hover:bg-paper-sunken',
                            !priority && 'border-dashed text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]',
                          )}
                        >
                          <Flag className="h-3 w-3 shrink-0" />
                          <span className="text-meta font-semibold uppercase tracking-[var(--tracking-caps)] opacity-70">
                            {t('tasks.drawer.priority')}
                          </span>
                          <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', priorityConfig.dot)} />
                          <SelectValue placeholder={t('tasks.drawer.none')} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none">{t('tasks.drawer.none')}</SelectItem>
                          {priorityOptions.map((option) => (
                            <SelectItem key={option} value={option}>
                              {t(TASK_PRIORITY_CONFIG[option].labelKey)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </ShadcnSelect>

                      {reminderLabel && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] bg-[color:var(--bg-muted)] px-2.5 py-0.5 text-meta font-medium text-[color:var(--text-secondary)]">
                          <Clock3 className="h-3 w-3" />
                          {reminderLabel}
                        </span>
                      )}
                    </div>

                    {/* What the status needs to be useful: who it waits on, or why it was let go. */}
                    {currentTask.status === 'waiting' ? (
                      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-meta">
                        <label className="inline-flex min-w-0 items-center gap-2">
                          <span className="shrink-0 font-semibold text-[color:var(--text-secondary)]">{t('tasks.drawer.waitingOn')}</span>
                          <Input
                            value={waitingOnDraft}
                            onChange={(event) => { editDirectField('waitingOn'); setWaitingOnDraft(event.target.value) }}
                            onBlur={commitWaitingOn}
                            onKeyDown={(event) => {
                              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                              event.preventDefault()
                              event.currentTarget.blur()
                            }}
                            placeholder={t('tasks.drawer.waitingOnPlaceholder')}
                            aria-label={t('tasks.drawer.waitingOn')}
                            className="h-7 w-72 max-w-full rounded-full border-dashed border-[color:var(--pencil-line)] bg-transparent px-3 text-meta shadow-none"
                          />
                        </label>
                        {waitingDays != null ? (
                          <span className="text-[color:var(--pencil)]">{t('tasks.drawer.waitingFor', { n: waitingDays })}</span>
                        ) : null}
                        {currentTask.chasedAt?.length ? (
                          <span className="text-[color:var(--pencil)]">
                            {t('tasks.chase.count', {
                              n: currentTask.chasedAt.length,
                              date: formatTaskDate(new Date(currentTask.chasedAt[currentTask.chasedAt.length - 1]).toLocaleDateString('en-CA')) ?? '',
                            })}
                          </span>
                        ) : null}
                        <Button type="button" variant="outline" size="sm" className={OUTLINE_PILL} onClick={handleChase} disabled={isSaving}>
                          <Send className="mr-1 h-3 w-3" />
                          {t('tasks.chase.action')}
                        </Button>
                      </div>
                    ) : null}
                    {/* Where it came from: an email or a page, one click back to it. */}
                    {editingSource || currentTask.sourceUrl ? (
                      <div className="mt-3 flex min-w-0 items-center gap-2 text-meta">
                        <span className="shrink-0 font-semibold text-[color:var(--text-secondary)]">{t('tasks.source.label')}</span>
                        {editingSource ? (
                          <Input
                            autoFocus
                            value={sourceDraft}
                            onChange={(event) => { editDirectField('sourceUrl'); setSourceDraft(event.target.value) }}
                            onBlur={commitSource}
                            onKeyDown={(event) => {
                              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                              event.preventDefault()
                              event.currentTarget.blur()
                            }}
                            placeholder={t('tasks.source.placeholder')}
                            aria-label={t('tasks.source.label')}
                            className="h-7 min-w-0 flex-1 rounded-full bg-transparent px-3 text-meta shadow-none"
                          />
                        ) : (
                          <>
                            <button
                              type="button"
                              className="inline-flex min-w-0 items-center gap-1 truncate text-[color:var(--text-primary)] underline-offset-2 hover:underline"
                              onClick={() => void getPlatform().openExternal(currentTask.sourceUrl!)}
                              title={currentTask.sourceUrl}
                            >
                              <ExternalLink className="h-3 w-3 shrink-0" />
                              <span className="truncate">{sourceLabel(currentTask.sourceUrl!)}</span>
                            </button>
                            <button type="button" className="shrink-0 text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]" onClick={() => setEditingSource(true)}>
                              {t('tasks.source.edit')}
                            </button>
                          </>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="mt-3 inline-flex items-center gap-1 text-meta text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]"
                        onClick={() => setEditingSource(true)}
                      >
                        <Link2 className="h-3 w-3" />
                        {t('tasks.source.add')}
                      </button>
                    )}
                    {currentTask.status === 'dropped' ? (
                      <label className="mt-3 flex min-w-0 items-center gap-2 text-meta">
                        <span className="shrink-0 font-semibold text-[color:var(--text-secondary)]">{t('tasks.drawer.dropReason')}</span>
                        <Input
                          value={dropReasonDraft}
                          onChange={(event) => { editDirectField('dropReason'); setDropReasonDraft(event.target.value) }}
                          onBlur={commitDropReason}
                          onKeyDown={(event) => {
                            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                            event.preventDefault()
                            event.currentTarget.blur()
                          }}
                          placeholder={t('tasks.drawer.dropReasonPlaceholder')}
                          aria-label={t('tasks.drawer.dropReason')}
                          className="h-7 min-w-0 flex-1 rounded-full bg-transparent px-3 text-meta shadow-none"
                        />
                      </label>
                    ) : null}
                  </div>
                </div>

                {/* Order: what/when first (dates, reminder, today), then context, then media. */}
                <section className="task-detail-summary">
                    {/* Summary */}
                    <label className="grid gap-1.5">
                      <span className="px-1 text-meta font-semibold uppercase tracking-[var(--tracking-caps)] text-[color:var(--text-secondary)]">{t('tasks.drawer.summary')}</span>
                      <Textarea
                        value={description}
                        onChange={(event) => setDescription(event.target.value)}
                        className="min-h-[90px] resize-none rounded-[var(--radius-md)] border-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] bg-[color:var(--bg-muted)] text-ui leading-6 shadow-none"
                        placeholder={t('tasks.drawer.summaryPlaceholder')}
                      />
                    </label>

                </section>
                  {/* ── SUBTASKS ── */}
                  <section
                    className="task-detail-card task-detail-card--side tdv2-section-enter rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] p-4 shadow-[var(--shadow-card)]"
                    style={{ animationDelay: '60ms' }}
                  >
                    {/* Header row */}
                    <div className="mb-4 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="task-detail-kicker flex items-center gap-1">
                          {t('tasks.drawer.subtasks')}
                          <HelpBadge label={t('tasks.drawer.subtasks')}>
                            {t('helpBadge.taskSubtasks')}
                          </HelpBadge>
                        </p>
                        <div className="mt-0.5 flex items-center gap-2">
                          <h2 className="task-detail-title">{t('tasks.drawer.executionChecklist')}</h2>
                          {subtasks.length > 0 && (
                            <span className={cn(
                              'rounded-full px-2 py-0.5 text-meta font-bold tabular-nums transition-colors duration-300',
                              allDone ? 'bg-tone-done-wash text-tone-done' : 'bg-[color:var(--bg-muted)] text-[color:var(--text-secondary)]',
                            )}>
                              {doneCount}/{subtasks.length}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-2">
                        {/* Progress ring */}
                        {subtasks.length > 0 && (
                          <div className="tdv2-progress-ring">
                            <svg viewBox="0 0 36 36" className="h-9 w-9 -rotate-90">
                              <circle cx="18" cy="18" r="14" fill="none" stroke="currentColor" strokeWidth="3" className="text-[color-mix(in_srgb,var(--text-primary)_8%,transparent)]" />
                              <circle
                                cx="18" cy="18" r="14"
                                fill="none" stroke="currentColor" strokeWidth="3"
                                strokeDasharray={`${2 * Math.PI * 14}`}
                                strokeDashoffset={`${2 * Math.PI * 14 * (1 - doneCount / subtasks.length)}`}
                                strokeLinecap="round"
                                className={cn(
                                  'transition-all duration-500',
                                  allDone ? 'text-tone-done' : 'text-ink-2',
                                )}
                              />
                            </svg>
                          </div>
                        )}
                        {/* Filter tabs */}
                        <div className="inline-flex items-center gap-0.5 rounded-full border border-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] bg-[color:var(--bg-muted)] p-0.5">
                          {([
                            { key: 'all', label: t('tasks.drawer.subtaskFilterAll') },
                            { key: 'todo', label: t('tasks.drawer.subtaskFilterTodo') },
                            { key: 'done', label: t('tasks.drawer.subtaskFilterDone') },
                          ] as const).map((option) => (
                            <button
                              key={option.key}
                              type="button"
                              onClick={() => setSubtaskFilter(option.key)}
                              className={cn(
                                'rounded-full px-2.5 py-1 text-meta font-semibold transition-all duration-200',
                                subtaskFilter === option.key
                                  ? 'bg-[var(--text-primary)] text-[var(--bg-elevated)] shadow-sm'
                                  : 'text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]',
                              )}
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Subtask list */}
                    <div className="space-y-1.5">
                      {visibleSubtasks.length > 0 ? (
                        visibleSubtasks.map((subtask) => (
                          <div
                            key={subtask.id}
                            className="group rounded-[var(--radius-md)] border border-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] bg-[color:var(--bg-muted)] px-3 py-2.5 transition-all duration-150 hover:border-[color-mix(in_srgb,var(--text-primary)_12%,transparent)] hover:shadow-sm"
                          >
                            <div className="task-popup-detail__subtask-checkbox-row flex items-center gap-2.5">
                              <AnimatedPlanCheckbox
                                checked={subtask.done}
                                className="shrink-0 self-center"
                                onChange={(event) => {
                                  if (!guardSubtasks()) return
                                  setSubtasks((prev) =>
                                    prev.map((item) => (item.id === subtask.id ? { ...item, done: event.target.checked } : item)),
                                  )
                                }}
                              />
                              <div className="task-popup-detail__subtask-title min-w-0 flex-1">
                                <input
                                  value={subtask.title}
                                  onChange={(event) => {
                                    if (!guardSubtasks()) return
                                    setSubtasks((prev) =>
                                      prev.map((item) => (item.id === subtask.id ? { ...item, title: event.target.value } : item)),
                                    )
                                  }}
                                  placeholder={t('tasks.drawer.subtaskPlaceholder')}
                                  className={cn('task-popup-detail__subtask-title-input', subtask.done && 'is-done')}
                                />
                              </div>
                              <button
                                type="button"
                                aria-label={t('tasks.workspace.removeSubtask')}
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[color:var(--text-secondary)] opacity-0 focus-visible:opacity-100 transition-all duration-150 hover:bg-tone-urgent-wash hover:text-tone-urgent group-hover:opacity-100"
                                onClick={() => {
                                  if (!guardSubtasks()) return
                                  setSubtasks((prev) => prev.filter((item) => item.id !== subtask.id))
                                }}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        ))
                      ) : subtasks.length > 0 ? <p>{t('tasks.drawer.noSubtasksInFilter')}</p> : null}
                    </div>

                    {/* Add subtask composer — aligned with the main task add composer */}
                    <form
                      className="mt-3 w-full"
                      onSubmit={(event) => {
                        event.preventDefault()
                        if (!guardSubtasks()) return
                        void subtaskComposer.submit()
                      }}
                    >
                      <div
                        className={cn(
                          'flex w-full items-center gap-3 rounded-xl border bg-[color:color-mix(in_srgb,var(--accent-action)_5%,var(--bg-elevated))] px-3.5 py-2 transition-all duration-300',
                          'border-[color:color-mix(in_srgb,var(--accent-action)_22%,transparent)]',
                          subtaskComposer.value.trim().length > 0
                            ? 'border-[color:color-mix(in_srgb,var(--accent-action)_50%,transparent)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--ink-1)_10%,transparent)]'
                            : '',
                        )}
                      >
                        <span
                          className="tasks-fg__hero-plus inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-none bg-transparent text-[color:var(--accent-action)] shadow-none"
                          style={{ transition: 'transform 320ms cubic-bezier(0.22,1,0.36,1)' }}
                          aria-hidden="true"
                        >
                          <Plus
                            className={cn(
                              'h-[18px] w-[18px] transition-transform duration-300',
                              subtaskComposer.value.trim().length > 0 ? 'rotate-90 scale-110' : 'rotate-0',
                            )}
                            strokeWidth={2.4}
                          />
                        </span>
                        <input
                          ref={subtaskComposer.inputRef as React.RefObject<HTMLInputElement>}
                          value={subtaskComposer.value}
                          onChange={(event) => subtaskComposer.setValue(event.target.value)}
                          onAnimationEnd={subtaskComposer.clearShake}
                          placeholder={t('tasks.drawer.addSubtask')}
                          className={cn(
                            'tasks-fg__input flex-1 h-auto min-h-0 border-0 bg-transparent px-0 py-0 text-ui font-medium shadow-none outline-none placeholder:text-muted-foreground/85 caret-[color:var(--accent-action)] focus-visible:ring-0',
                            subtaskComposer.isShaking && 'is-shaking',
                          )}
                        />
                        <Button
                          type="submit"
                          size="sm"
                          disabled={!subtaskComposer.canSubmit}
                          className={cn(
                            'tasks-fg__add-btn h-8 shrink-0 gap-1.5 rounded-md px-3 text-xs font-semibold text-[color:var(--cta-fg)] shadow-none transition-all duration-300',
                            'bg-[color:var(--accent-action)] hover:bg-[color:color-mix(in_srgb,var(--accent-action)_88%,var(--bg-elevated))] hover:shadow-[0_6px_16px_-6px_color-mix(in_srgb,var(--ink-1)_50%,transparent)] active:scale-[0.96]',
                            subtaskComposer.value.trim().length > 0
                              ? 'opacity-100 scale-100 shadow-[0_2px_10px_-2px_color-mix(in_srgb,var(--ink-1)_40%,transparent)]'
                              : 'opacity-60 scale-[0.94]',
                          )}
                          style={{ transitionTimingFunction: 'cubic-bezier(0.34,1.56,0.64,1)' }}
                        >
                          {subtasksLocked ? <PremiumMark /> : null}
                          {t('tasks.drawer.add')}
                          <kbd
                            className="inline-flex items-center justify-center rounded border border-current/25 bg-current/10 px-1 font-mono text-meta font-normal leading-none opacity-80"
                            style={{ letterSpacing: 0 }}
                          >
                            ⏎
                          </kbd>
                        </Button>
                      </div>
                    </form>
                  </section>

                  {/* ── NOTES ── */}
                  {canLaunchFocus
                    ? <RoutedTaskNotesPanel key={currentTask.id} taskId={currentTask.id} taskTitle={currentTask.title} flushRef={flushNotes} onSaveState={trackNoteState} />
                    : <TaskNotesPanel key={currentTask.id} taskId={currentTask.id} taskTitle={currentTask.title} flushRef={flushNotes} onSaveState={trackNoteState} />}

                <TaskProgressCard task={currentTask} onUpdated={onUpdated} />

                <TaskAttachmentsSection
                  attachments={attachments}
                  onChange={(next) => setAttachments(next)}
                />

              </div>
            </ScrollArea>

            {/* ─── DIVIDER ─── */}
            <div
              role="separator"
              tabIndex={0}
              aria-label={t('tasks.drawer.resizeColumns')}
              aria-orientation="vertical"
              aria-controls={primaryPaneId}
              aria-valuemin={TASK_DRAWER_MIN_LEFT_RATIO * 100}
              aria-valuemax={TASK_DRAWER_MAX_LEFT_RATIO * 100}
              aria-valuenow={Math.round(leftRatio * 100)}
              className="task-detail-divider h-full cursor-col-resize touch-none"
              onPointerDown={beginSplitResize}
              onDoubleClick={toggleSplitPreset}
              onKeyDown={resizeWithKeyboard}
            >
              <span aria-hidden>{Math.round(leftRatio * 100)}%</span>
            </div>

            {/* ════ RIGHT PANE ════ */}
            <aside className="task-detail-aside flex min-h-0 min-w-0 flex-col">
              <ScrollArea className="task-detail-pane task-detail-pane--right min-h-0 min-w-0 flex-1">
                <div className="task-detail-column min-w-0 space-y-4 px-5 py-6">

                {/* ── CORE PROPERTIES ── */}
                <section
                  className="task-detail-card tdv2-section-enter rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] p-5 shadow-[var(--shadow-card-lg)]"
                  style={{ animationDelay: '40ms' }}
                >
                  <p className="task-detail-kicker">{t('tasks.workspace.schedule')}</p>
                  <h2 className="task-detail-title mt-0.5">{t('tasks.drawer.coreProperties')}</h2>

                  <div className="mt-4 space-y-3">
                    {/* Today toggle */}
                    <div className="flex items-center justify-between rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] bg-[color:var(--bg-muted)] px-4 py-3">
                      <div className="min-w-0">
                        <p className="text-ui font-semibold text-[color:var(--text-primary)]">{t('tasks.today.title')}</p>
                        <p className="mt-0.5 text-meta text-[color:var(--text-secondary)]">{t('tasks.today.switchHint')}</p>
                      </div>
                      <Switch checked={isToday} onCheckedChange={setIsToday} aria-label={t('tasks.today.title')} />
                    </div>

                    {/* Due date + reminder */}
                    <div className="grid gap-3">
                      <label className="grid gap-1.5">
                        <span className="px-1 text-meta font-semibold uppercase tracking-[var(--tracking-caps)] text-[color:var(--text-secondary)]">{t(currentTask.status === 'waiting' ? 'tasks.workspace.followUp' : 'tasks.drawer.dueDate')}</span>
                        <DatePicker value={dueDate} onChange={handleDueDateChange} placeholder={t('tasks.drawer.setDate')} className="task-detail-picker rounded-[var(--radius-md)]" />
                      </label>
                      <label className="grid gap-1.5">
                        <span className="px-1 text-meta font-semibold uppercase tracking-[var(--tracking-caps)] text-[color:var(--text-secondary)]">{t('tasks.drawer.reminder')}</span>
                        <DateTimePicker
                          dateValue={reminderDate}
                          timeValue={reminderTime}
                          onDateChange={(date) => {
                            const nextDate = date ?? ''
                            setReminderDate(nextDate)
                            if (!nextDate) setReminderTime('')
                          }}
                          onTimeChange={(time) => setReminderTime(time ?? '')}
                          placeholder={t('tasks.drawer.setReminder')}
                          ariaLabel={t('tasks.drawer.reminder')}
                          className="w-full"
                          triggerClassName="task-detail-picker rounded-[var(--radius-md)]"
                        />
                      </label>
                    </div>

                    {/* Repeat */}
                    <div className="grid gap-1.5">
                      <span className="px-1 text-meta font-semibold uppercase tracking-[var(--tracking-caps)] text-[color:var(--text-secondary)]">{t('tasks.drawer.repeat')}</span>
                      <ShadcnSelect value={recurrenceValue} onValueChange={handleRecurrenceChange}>
                        <SelectTrigger
                          aria-label={t('tasks.drawer.repeat')}
                          className="task-detail-picker h-auto min-h-11 w-full justify-start gap-2 rounded-[var(--radius-md)] border-[var(--border)] bg-[var(--bg-muted)] px-3 py-2.5 text-body font-normal shadow-none"
                        >
                          <Repeat className="h-3.5 w-3.5 shrink-0 text-[color:var(--text-secondary)]" />
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">{t('tasks.recurrence.none')}</SelectItem>
                          {recurrenceOptions.map((value) => (
                            <SelectItem key={value} value={value}>
                              {/* The chosen rule reads as stored (e.g. 每月 31 日 even on a 28-day month). */}
                              {describeTaskRecurrence(
                                value === recurrenceValue ? currentTask.recurrence : recurrenceFromOption(value, dueDate || undefined),
                                t,
                              )}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </ShadcnSelect>
                      {currentTask.recurrence ? (
                        <span className="px-1 text-meta text-[color:var(--text-secondary)]">{t('tasks.drawer.repeatHint')}</span>
                      ) : null}
                    </div>

                    {/* Date range */}
                    <label className="grid gap-1.5">
                      <span className="px-1 text-meta font-semibold uppercase tracking-[var(--tracking-caps)] text-[color:var(--text-secondary)]">{t('tasks.drawer.dateRange')}</span>
                      <DateRangePicker
                        value={{ startDate, endDate }}
                        className="task-detail-picker rounded-[var(--radius-md)]"
                        onChange={({ startDate: nextStartDate, endDate: nextEndDate }) => {
                          setStartDate(nextStartDate ?? '')
                          setEndDate(nextEndDate ?? '')
                        }}
                      />
                    </label>

                  </div>
                </section>

                <TaskProjectAssignCard
                  projectId={projectId}
                  projects={projects}
                  onChange={(next) => setProjectId(next)}
                />

                {/* ── TAGS ── */}
                <section
                  className="task-detail-card task-detail-tags tdv2-section-enter rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] p-5 shadow-[var(--shadow-card-lg)]"
                  style={{ animationDelay: '80ms' }}
                >
                  <div className="task-detail-property-heading">
                    <p className="task-detail-kicker">{t('tasks.drawer.tags')}</p>
                    <Popover open={tagPickerOpen} onOpenChange={setTagPickerOpen}>
                      <PopoverTrigger asChild>
                        <Button type="button" variant="ghost" size="sm"
                          className="task-detail-tags__add">
                          <Plus className="mr-1.5 h-3.5 w-3.5" />
                          {t('tasks.drawer.newTag')}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent
                        className="w-[260px] max-w-[calc(100vw-2rem)] rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] p-0 shadow-[var(--shadow-card-lg)] motion-reduce:!animate-none"
                        align="end"
                        sideOffset={10}
                        collisionPadding={8}
                        aria-label={t('tasks.drawer.tags')}
                      >
                        <div className="flex max-h-[calc(var(--radix-popover-content-available-height)/var(--overlay-scale,1)-2px)] flex-col overflow-y-auto overscroll-contain">
                          <div ref={tagListRef} className="max-h-72 min-h-12 space-y-0.5 overflow-y-auto overscroll-contain p-1.5">
                            {tagOptions.map((tagName) => {
                              const selected = tags.some((item) => item.toLowerCase() === tagName.toLowerCase())
                              const tone = getTaskTagTone(tagName)
                              return (
                                <button
                                  key={tagName}
                                  type="button"
                                  aria-pressed={selected}
                                  className={cn(
                                    'flex w-full items-center justify-between gap-2 rounded-[var(--radius-md)] px-3 py-2 text-left transition-colors',
                                    selected ? 'bg-[color:var(--surface-hover)]' : 'hover:bg-[color:var(--surface-hover)]',
                                  )}
                                  onClick={() => toggleTag(tagName)}
                                >
                                  <span className={cn('task-detail-tag inline-flex min-w-0 items-center gap-1.5 rounded-md px-2 py-0.5 text-meta font-medium', tone.badge)}>
                                    <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', tone.dot)} />
                                    <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{tagName}</span>
                                  </span>
                                  {selected ? <Check className="h-3 w-3 shrink-0 text-[color:var(--text-secondary)]" /> : null}
                                </button>
                              )
                            })}
                          </div>
                          <form
                            className="flex shrink-0 items-center gap-2 border-t border-[var(--border)] p-3"
                            onSubmit={(event) => { event.preventDefault(); addCustomTag() }}
                          >
                            <Input
                              value={tagDraft}
                              onChange={(event) => setTagDraft(event.target.value)}
                              aria-label={t('tasks.drawer.customTag')}
                              placeholder={t('tasks.drawer.customTag')}
                              className="h-9 rounded-[var(--radius-md)] border-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] bg-[color:var(--bg-muted)] text-ui"
                            />
                            <Button type="submit" size="sm" className="h-9 shrink-0 rounded-full px-3.5 text-meta font-semibold" disabled={!tagDraft.trim()}>
                              {t('tasks.drawer.add')}
                            </Button>
                          </form>
                        </div>
                      </PopoverContent>
                    </Popover>
                  </div>
                  <div className="task-detail-tags__values flex flex-wrap gap-2">
                    {tags.length > 0 ? (
                      tags.map((tagName) => {
                        const tone = getTaskTagTone(tagName)
                        return (
                          <span key={tagName} className={cn('task-detail-tag inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-meta font-medium', tone.badge)}>
                            <span className={cn('h-1.5 w-1.5 rounded-full', tone.dot)} />
                            {tagName}
                          </span>
                        )
                      })
                    ) : (
                      <p className="text-ui text-[color:var(--text-secondary)]">{t('tasks.drawer.noTags')}</p>
                    )}
                  </div>
                </section>

                {/* ── ACTIVITY ── */}
                <section
                  className="task-detail-card-shell tdv2-section-enter"
                  style={{ animationDelay: '120ms' }}
                >
                  <div className="task-detail-card rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] p-5 shadow-[var(--shadow-card-lg)]">
                    <p className="task-detail-kicker">{t('tasks.drawer.activity')}</p>
                    <h2 className="task-detail-title mt-0.5">{t('tasks.drawer.systemTimeline')}</h2>
                    <div className="mt-4">
                      {activityLogs.length === 0 ? (
                        <div className="rounded-[var(--radius-md)] border border-dashed border-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] bg-[color:var(--bg-muted)] px-4 py-5 text-center text-ui text-[color:var(--text-secondary)]">
                          {t('tasks.drawer.noActivity')}
                        </div>
                      ) : (
                        <div className="tdv2-timeline">
                          {activityLogs.map((log, index) => (
                            <div
                              key={log.id}
                              className={cn('tdv2-timeline-item', index < activityLogs.length - 1 && 'tdv2-timeline-item--lined')}
                            >
                              <div className="tdv2-timeline-dot" />
                              <div className="tdv2-timeline-content">
                                <p className="text-ui font-medium leading-[1.4] text-[color:var(--text-primary)]">
                                  {localizeActivityMessage(log.message, t)}
                                </p>
                                <p className="mt-1 text-meta text-[color:var(--text-secondary)]">{formatTaskDateTime(log.createdAt)}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </section>
                </div>
              </ScrollArea>
            </aside>
          </div>
        </div>
      ) : null}
    </Dialog>
  )
}

// Let the closing drawer finish both its animation and its own queued
// writes. Opening a different task must never reuse that save queue.
const TaskDrawer = (props: TaskDrawerProps) => {
  const id = props.task?.id
  const [lastId, setLastId] = useState(id)
  useEffect(() => {
    if (id) setLastId(id)
  }, [id])
  return <TaskDrawerSession key={id ?? lastId} {...props} />
}

export default TaskDrawer
