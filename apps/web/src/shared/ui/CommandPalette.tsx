import { subscribeEditorCommits } from '../navigation/editorCommits'
import { restoreEditorFocus, syncEditorSelection } from '../util/restoreEditorFocus'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Command } from 'cmdk'
import * as Dialog from '@radix-ui/react-dialog'
import { useAuthGate } from '../../features/auth/AuthGateContext'
import {
  Users,
  X,
  Calendar,
  CalendarDays,
  CalendarPlus,
  Compass,
  FileDown,
  FileText,
  FolderKanban,
  Home,
  LayoutList,
  ListTodo,
  Map as MapIcon,
  MapPin,
  NotebookPen,
  NotebookText,
  Plane,
  Play,
  Plus,
  Search,
  Settings,
  SquareActivity,
  Trash2,
  CircleCheck,
  Circle,
} from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { db } from '../../data/db'
import { customerSearchBody } from '../../features/crm/crmModel'
import { useLabs } from '../../features/labs/LabsContext'
import { tasksRepo } from '../../data/repositories/tasksRepo'
import { notesRepo } from '../../data/repositories/notesRepo'
import { diaryRepo } from '../../data/repositories/diaryRepo'
import { projectsRepo } from '../../data/repositories/projectsRepo'
import { createTaskFromQuickInput } from '../../features/tasks/application/taskActions'
import { requestOpen } from '../navigation/openRequest'
import { appIntlLocale } from '../i18n/format'
import CommandTaskActions from './CommandTaskActions'
import { AppNumber } from './AppNumber'
import { searchDocs, type SearchDoc, type SearchKind } from './commandSearch'
import { buildDiaryEntryRoute, buildNoteDetailRoute, buildTaskDetailRoute, buildTripDetailRoute, ROUTES } from '../../app/routes/routes'
import { emitTasksChanged, subscribeTasksChanged } from '../../features/tasks/taskSync'
import { useToast } from './toast/toast'
import { useTripCommandContext } from '../../features/trips/tripCommandRegistry'
import { useSharedFocusTimer } from '../../features/focus/useSharedFocusTimer'
import CommandQuickActions, { type QuickActionHandler } from './CommandQuickActions'
import { tripsRepo } from '../../features/trips/tripsRepo'
import type { DiaryEntry, NoteItem, TaskItem, TripRecord } from '../../data/models/types'
import { useI18n } from '../i18n/useI18n'
import type { TranslationKey } from '../i18n/types'
import { readCurrentUserRecentCommandTargets, rememberCurrentUserRecentCommandTarget, resolveRecentCommandTargets } from './recentCommandTargets'

type CommandPaletteProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

// `keywords` keep English search terms working in every UI language.
const ACTIONS: Array<{ id: string; labelKey: TranslationKey; keywords: string; icon: typeof ListTodo; to: string }> = [
  { id: 'crm', labelKey: 'commandPalette.nav.crm', keywords: 'crm customers 客户 销售', icon: Users, to: ROUTES.CRM },
  { id: 'dashboard', labelKey: 'commandPalette.nav.dashboard', keywords: 'dashboard home', icon: Home, to: ROUTES.DASHBOARD },
  { id: 'timeline', labelKey: 'commandPalette.nav.timeline', keywords: 'timeline activity', icon: SquareActivity, to: ROUTES.TIMELINE },
  { id: 'tasks', labelKey: 'commandPalette.nav.tasks', keywords: 'tasks todo', icon: ListTodo, to: ROUTES.TASKS },
  { id: 'note', labelKey: 'commandPalette.nav.note', keywords: 'notes note', icon: NotebookText, to: ROUTES.NOTE },
  { id: 'calendar', labelKey: 'commandPalette.nav.calendar', keywords: 'calendar', icon: CalendarDays, to: ROUTES.CALENDAR },
  { id: 'projects', labelKey: 'commandPalette.nav.projects', keywords: 'projects', icon: FolderKanban, to: ROUTES.PROJECTS },
  { id: 'trips', labelKey: 'commandPalette.nav.trips', keywords: 'trips travel', icon: Plane, to: ROUTES.TRIPS },
  { id: 'focus', labelKey: 'commandPalette.nav.focus', keywords: 'focus pomodoro timer', icon: Play, to: ROUTES.FOCUS },
  { id: 'diary', labelKey: 'commandPalette.nav.diary', keywords: 'diary journal', icon: NotebookPen, to: ROUTES.DIARY },
  { id: 'settings', labelKey: 'commandPalette.nav.settings', keywords: 'settings preferences', icon: Settings, to: ROUTES.SETTINGS },
]

const RESULT_GROUPS: Array<{ kind: SearchKind; headingKey: TranslationKey }> = [
  { kind: 'customer', headingKey: 'commandPalette.group.customers' },
  { kind: 'task', headingKey: 'commandPalette.group.tasks' },
  { kind: 'note', headingKey: 'commandPalette.group.notes' },
  { kind: 'diary', headingKey: 'commandPalette.group.diary' },
  { kind: 'project', headingKey: 'commandPalette.group.projects' },
]

const RESULT_LABEL_KEYS: Record<SearchKind, TranslationKey> = {
  customer: 'commandPalette.group.customers',
  task: 'commandPalette.group.tasks',
  note: 'commandPalette.group.notes',
  diary: 'commandPalette.group.diary',
  project: 'commandPalette.group.projects',
}

/** Loads everything ⌘K can find: tasks, notes, diary entries and projects (all local). */
const taskDoc = (task: TaskItem): SearchDoc => ({
  kind: 'task',
  id: task.id,
  task,
  title: task.title,
  body: [task.description, task.progressNote, task.waitingOn, ...task.subtasks.map((item) => item.title), ...task.tags].filter(Boolean).join(' '),
  closed: task.status === 'done' || task.status === 'dropped',
  updatedAt: task.updatedAt,
})

// A native button owns Enter. Otherwise cmdk activates the highlighted result.
const keepButtonKeys = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
  if (event.key === 'Enter' || event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End') {
    event.stopPropagation()
  }
}

// The soft keyboard can pan the visual viewport without resizing the layout viewport.
const fitCommandMenu = (panel: HTMLDivElement | null) => {
  const viewport = window.visualViewport
  if (!panel || !viewport) return
  const fit = () => {
    if (viewport.scale > 1.01) return
    panel.style.setProperty('--command-vh', viewport.height + 'px')
    panel.style.setProperty('--command-offset', viewport.offsetTop + 'px')
  }
  fit()
  viewport.addEventListener('resize', fit)
  viewport.addEventListener('scroll', fit)
  return () => {
    viewport.removeEventListener('resize', fit)
    viewport.removeEventListener('scroll', fit)
  }
}

const editorDocs = (untitled: string) => {
  const dates = new Intl.DateTimeFormat(appIntlLocale(), { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' })
  return {
    note: (note: NoteItem): SearchDoc => ({
      kind: 'note', id: note.id, title: note.title.trim() || untitled, body: note.contentMd, updatedAt: note.updatedAt,
    }),
    diary: (entry: DiaryEntry): SearchDoc => {
      const day = new Date(entry.dateKey + 'T12:00:00')
      return {
        kind: 'diary', id: entry.id, title: Number.isNaN(day.getTime()) ? entry.dateKey : dates.format(day),
        body: entry.contentMd, updatedAt: entry.updatedAt,
      }
    },
  }
}

const loadSearchDocs = async (editors: ReturnType<typeof editorDocs>, crmInstalled: boolean) => {
  let partial = false
  const read = async <T,>(request: Promise<T[]>): Promise<T[]> => {
    try {
      return await request
    } catch {
      partial = true
      return []
    }
  }
  const [tasks, notes, diary, projects, customers] = await Promise.all([
    read(tasksRepo.list()),
    read(notesRepo.list()),
    read(diaryRepo.listActive()),
    read(projectsRepo.list()),
    crmInstalled ? read(db.crmCustomers.toArray()) : [],
  ])
  const docs = [
    ...customers.map((c): SearchDoc => ({ kind: 'customer', id: c.id, title: c.name, body: customerSearchBody(c), closed: !!c.archivedAt, updatedAt: c.updatedAt })),
    ...tasks.map(taskDoc),
    ...notes.map(editors.note),
    ...diary.filter(entry => entry.contentMd.trim()).map(editors.diary),
    ...projects.map((project): SearchDoc => ({
      kind: 'project',
      id: project.id,
      title: project.title,
      body: [project.description, project.goal, project.nextAction].filter(Boolean).join(' '),
      closed: project.status === 'archived' || project.status === 'done',
      updatedAt: project.updatedAt,
    })),
  ]
  return { docs, partial }
}

const VIEW_OPTIONS = [
  { id: 'list', labelKey: 'commandPalette.view.list', icon: LayoutList },
  { id: 'timeline', labelKey: 'commandPalette.view.timeline', icon: Calendar },
  { id: 'map', labelKey: 'commandPalette.view.map', icon: MapIcon },
] as const

const CommandPalette = ({ open, onOpenChange }: CommandPaletteProps) => {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) return
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return
      if (document.querySelector('[role="alertdialog"]:not([data-state="closed"])')) {
        event.preventDefault()
        return
      }
      const dialog = event.target instanceof Element ? event.target.closest('[role="dialog"]') : null
      if (dialog && !dialog.matches('.command-palette, .task-drawer-panel')) return
      if (dialog?.matches('.task-drawer-panel') && event.target instanceof HTMLElement && event.target.isContentEditable) return
      event.preventDefault()
      if (!open) syncEditorSelection(event.target)
      onOpenChange(!open)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onOpenChange, open])

  // Unmounting releases the full-text index and prevents stale results on reopen.
  return open ? <CommandMenu onOpenChange={onOpenChange} /> : null
}

const CommandMenu = ({ onOpenChange }: Pick<CommandPaletteProps, 'onOpenChange'>) => {
  const { t, language } = useI18n()
  const { isGated, requireAuth } = useAuthGate()
  const { catalog } = useLabs()
  const crmInstalled = catalog.some(f => f.featureKey === 'crm' && f.state === 'installed')
  const navigate = useNavigate()
  const location = useLocation()
  const toast = useToast()
  const [activeResult, setActiveResult] = useState('')
  const [query, setQuery] = useState('')
  const [preedit, setPreedit] = useState<string | null>(null)
  const tripCtx = useTripCommandContext()
  const [trips, setTrips] = useState<TripRecord[]>([])
  const [searchIndex, setSearchIndex] = useState<SearchDoc[]>([])
  const [recentTargets, setRecentTargets] = useState(readCurrentUserRecentCommandTargets)
  const previouslyFocusedElement = useRef<HTMLElement | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)
  const timer = useSharedFocusTimer({ defaultDurationMinutes: 25 })
  const [indexState, setIndexState] = useState<'loading' | 'ready' | 'partial'>('loading')
  // The selected command must not fall through to “create task” while the timer loads.
  const loadState = tripCtx || timer.loadState === 'ready' ? indexState
    : timer.loadState === 'loading' || indexState === 'loading' ? 'loading' : 'partial'
  const quickBusy = useRef(false)
  const [pending, setPending] = useState('')
  const [quickError, setQuickError] = useState<'salary.saveFailed' | 'tasks.flow.mutationFailed' | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [creatingQuery, setCreatingQuery] = useState('')
  const creating = useRef(false)
  const userSelected = useRef(false)
  const composing = useRef(false)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    let cancelled = false
    let refresh = 0
    const refreshTasks = async () => {
      const version = ++refresh
      try {
        const tasks = await tasksRepo.list()
        if (cancelled || version !== refresh) return
        setSearchIndex(docs => [...tasks.map(taskDoc), ...docs.filter(doc => doc.kind !== 'task')])
      } catch {
        if (!cancelled && version === refresh) setIndexState('partial')
      }
    }
    const unsubscribe = subscribeTasksChanged(() => void refreshTasks())
    // A debounced editor write may commit after the palette takes its
    // snapshot. Merge only that record, including commits during the read.
    const editors = editorDocs(t('notes.trash.untitled'))
    type Edit = { saved: SearchDoc; replaces?: string }
    const pending: Edit[] = []
    let loaded = false
    const mergeCommit = (docs: SearchDoc[], { saved, replaces }: Edit) => {
      // A conflict creates a new ID. Retire the old snapshot until the
      // editor can supply the original again, if it is still active.
      const next = replaces ? docs.filter(doc =>
        doc.kind !== saved.kind || doc.id !== replaces || doc.updatedAt > saved.updatedAt
      ) : docs
      const same = (doc: SearchDoc) => doc.kind === saved.kind && doc.id === saved.id
      if (next.some(doc => same(doc) && doc.updatedAt > saved.updatedAt)) return next
      const merged = next.filter(doc => !same(doc))
      if (saved.kind !== 'diary' || saved.body.trim()) merged.push(saved)
      return merged
    }
    const unsubscribeEditors = subscribeEditorCommits(commit => {
      const saved = commit.kind === 'note' ? editors.note(commit.record) : editors.diary(commit.record)
      if (commit.replaces) saved.meta = language === 'zh' ? '已另存副本' : 'Saved copy'
      const edit = { saved, replaces: commit.replaces }
      if (loaded) setSearchIndex(docs => mergeCommit(docs, edit))
      else pending.push(edit)
    })
    setIndexState('loading')
    setSearchIndex([])
    setTrips([])
    void Promise.allSettled([loadSearchDocs(editors, crmInstalled), tripsRepo.list()])
      .then(([docs, routes]) => {
        if (cancelled) return
        loaded = true
        setSearchIndex(pending.reduce(mergeCommit, docs.status === 'fulfilled' ? docs.value.docs : []))
        pending.length = 0
        if (routes.status === 'fulfilled') setTrips(routes.value)
        setIndexState(docs.status === 'fulfilled' && !docs.value.partial && routes.status === 'fulfilled' ? 'ready' : 'partial')
        if (refresh) void refreshTasks()
      })
    return () => {
      cancelled = true
      unsubscribe()
      unsubscribeEditors()
    }
  }, [t, language, crmInstalled, attempt])

  const createTask = async () => {
    const raw = query.trim()
    if (!raw || creating.current || loadState !== 'ready') return
    creating.current = true
    setCreatingQuery(raw)
    setSaveFailed(false)
    try {
      const created = await createTaskFromQuickInput(raw)
      emitTasksChanged('command-palette:create-task')
      if (!mounted.current) return
      if (inputRef.current?.value.trim() !== raw) {
        // The user has moved on. Keep the new search open.
        toast.push({ variant: 'success', message: t('timeline.event.task.created') + ' · ' + created.title })
        return
      }
      previouslyFocusedElement.current = null
      onOpenChange(false)
      navigate(ROUTES.TASKS)
    } catch {
      if (mounted.current && inputRef.current?.value.trim() === raw) setSaveFailed(true)
      else toast.push({ variant: 'error', message: t('commandPalette.error') })
    } finally {
      creating.current = false
      if (mounted.current) setCreatingQuery('')
    }
  }

  const openHit = (hit: SearchDoc) => {
    const params = new URLSearchParams(location.search)
    const sameTask = hit.kind === 'task' && location.pathname === ROUTES.TASKS && params.get('task') === hit.id
    const sameCustomer = hit.kind === 'customer' && location.pathname === ROUTES.CRM && params.get('customer') === hit.id
    if (!sameTask && !sameCustomer) previouslyFocusedElement.current = null
    onOpenChange(false)
    if (hit.kind === 'customer') {
      // CRM records the visit only after any unsaved editor has allowed it.
      if (sameCustomer) navigate(location, { replace: true, state: { ...location.state, commandCustomer: hit.id } })
      else navigate(`${ROUTES.CRM}?customer=${encodeURIComponent(hit.id)}`, { state: { commandCustomer: hit.id } })
      return
    }
    setRecentTargets(rememberCurrentUserRecentCommandTarget({ kind: hit.kind, id: hit.id }))
    if (hit.kind === 'project') {
      navigate(`${ROUTES.PROJECTS}/${hit.id}`)
      return
    }
    if (hit.kind === 'task') {
      if (sameTask) return
      requestOpen('task', hit.id)
      navigate(buildTaskDetailRoute(hit.id))
      return
    }
    if (hit.kind === 'note') {
      requestOpen('note', hit.id)
      if (location.pathname !== ROUTES.NOTE || params.get('note') !== hit.id) navigate(buildNoteDetailRoute(hit.id))
      return
    }
    if (location.pathname === ROUTES.DIARY && params.get('entry') === hit.id) {
      requestOpen('diary', hit.id)
      return
    }
    navigate(buildDiaryEntryRoute(hit.id))
  }

  const run = (fn: () => void) => {
    previouslyFocusedElement.current = null
    onOpenChange(false)
    fn()
  }

  const trimmed = query.trim()
  const runQuick: QuickActionHandler = (id, act) => {
    if (quickBusy.current) return
    if (isGated) onOpenChange(false)
    requireAuth(async () => {
      quickBusy.current = true
      setPending(id)
      setQuickError(null)
      const sameSearch = () => mounted.current && inputRef.current?.value.trim() === trimmed
      try {
        const result = await act()
        // startForTask already explains a failed start and retains the timer selection.
        if (id === 'focus-start' && !result) return
        if (result === false) throw new Error('Local write failed')
        if (sameSearch()) onOpenChange(false)
      } catch {
        const key = id.startsWith('break-') ? 'salary.saveFailed' : 'tasks.flow.mutationFailed'
        if (sameSearch()) setQuickError(key)
        else toast.push({ variant: 'error', message: t(key) })
      } finally {
        quickBusy.current = false
        if (mounted.current) setPending('')
      }
    })
  }
  const needle = trimmed.toLowerCase()
  const hits = useMemo(() => searchDocs(searchIndex, trimmed), [searchIndex, trimmed])
  useLayoutEffect(() => {
    // Late content results precede built-in commands. Respect an explicit
    // arrow-key choice the user made while the local index was loading.
    if (!trimmed || userSelected.current) return
    for (const { kind } of RESULT_GROUPS) {
      const first = hits.find(hit => hit.kind === kind)
      if (!first) continue
      setActiveResult(`${kind}:${first.id}`)
      break
    }
  }, [hits, trimmed])
  const taskHit = hits.find(hit=>hit.kind==='task' && 'task:'+hit.id===activeResult && !hit.closed)?.task
  const recentDocs = useMemo(() => resolveRecentCommandTargets(recentTargets, searchIndex), [recentTargets, searchIndex])

  // Filtering is done here, not by cmdk, so content results keep their ranking and come first.
  const matches = (text: string) => !needle || text.toLowerCase().includes(needle)
  const currentTripId = tripCtx?.trip.id
  const otherTrips = trips.filter((trip) => trip.id !== currentTripId && matches(`${trip.title} ${trip.destination ?? ''} trip`))
  const visibleActions = ACTIONS.filter((action) => (action.id !== 'crm' || crmInstalled) && matches(`${t(action.labelKey)} ${action.keywords}`))

  return (
    <Dialog.Root open onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="command-palette__backdrop" />
        <Dialog.Content ref={fitCommandMenu} className="command-palette" aria-describedby={undefined}
          onOpenAutoFocus={event => {
            event.preventDefault()
            previouslyFocusedElement.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
            inputRef.current?.focus()
          }}
          onCloseAutoFocus={event => {
            event.preventDefault()
            restoreEditorFocus(previouslyFocusedElement.current)
          }}
          onEscapeKeyDown={event => {
            if (event.isComposing || event.keyCode === 229 || composing.current ||
              (event.target instanceof Element && event.target.closest('.command-task-ops[data-editing-date]'))) {
              event.preventDefault()
            }
          }}>
          <Dialog.Title className="sr-only">{t('commandPalette.aria')}</Dialog.Title>
          <Command disablePointerSelection={hits.some(hit=>!!hit.task && !hit.closed)} value={activeResult} onValueChange={setActiveResult} className="command-palette__panel" label={t('commandPalette.aria')} shouldFilter={false} loop>
            <div className="command-palette__input-row">
              <Search size={19} aria-hidden="true" />
              <Command.Input
                ref={inputRef}
                value={preedit ?? query}
                onValueChange={value => {
                  if (composing.current) {
                    setPreedit(value)
                    return
                  }
                  userSelected.current = false
                  setQuery(value)
                  setQuickError(null)
                  setSaveFailed(false)
                }}
                onCompositionStart={() => { composing.current = true }}
                onCompositionEnd={event => {
                  composing.current = false
                  userSelected.current = false
                  setPreedit(null)
                  setQuery(event.currentTarget.value)
                  setQuickError(null)
                  setSaveFailed(false)
                }}
                placeholder={tripCtx ? t('commandPalette.placeholderTrip') : t(window.innerWidth < 560 ? 'commandPalette.mobilePlaceholder' : 'commandPalette.placeholder')}
                onKeyDown={event => {
                  if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
                    event.stopPropagation()
                    return
                  }
                  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) userSelected.current = true
                  if (event.key !== 'Enter') return
                  if (event.repeat || quickBusy.current || (trimmed && indexState === 'loading')) {
                    // The selected day's command is local to this trip. It doesn't depend on the search index.
                    const day = !event.repeat && tripCtx?.trip.itinerary.find(item =>
                      activeResult === `add:${item.day}` && t('commandPalette.addActivity', { n: item.day }).toLowerCase() === needle)
                    if (day) return
                    event.preventDefault()
                    event.stopPropagation()
                  }
                }}
              />
              <Dialog.Close onKeyDown={keepButtonKeys} className="command-palette__close" aria-label={t('commandPalette.close')}><X size={17} /></Dialog.Close>
            </div>
            {loadState !== 'ready' && (trimmed || (!tripCtx && timer.loadState === 'failed')) && (
              <div className="command-palette__status fg-reveal" role="status">
                <span>{t(loadState === 'loading' ? 'commandPalette.loading' : 'commandPalette.partial')}</span>
                {loadState === 'partial' && (
                  <button type="button" onKeyDown={keepButtonKeys} onClick={() => {
                    userSelected.current = false
                    inputRef.current?.focus({ preventScroll: true })
                    if (timer.loadState === 'failed') void timer.reload()
                    setAttempt(n => n + 1)
                  }}>{t('tasks.flow.retry')}</button>
                )}
              </div>
            )}
            {quickError && <p className="command-palette__status fg-reveal" role="alert">{t(quickError)}</p>}
            {saveFailed && <p className="command-palette__status" role="alert">{t('commandPalette.error')}</p>}
            <Command.List className="command-palette__list">
              {!trimmed && recentDocs.length > 0 ? (
                <Command.Group heading={t('commandPalette.group.recent')} className="command-palette__group">
                  {recentDocs.map((doc) => {
                    const Icon = doc.kind === 'task' ? (doc.closed ? CircleCheck : Circle) : doc.kind === 'note' ? FileText : doc.kind === 'diary' ? NotebookPen : doc.kind === 'customer' ? Users : FolderKanban
                    return (
                      <Command.Item
                        key={`recent:${doc.kind}:${doc.id}`}
                        value={`recent:${doc.kind}:${doc.id}`}
                        className={`command-palette__item command-palette__item--result${doc.closed ? ' is-closed' : ''}`}
                        onSelect={() => openHit(doc)}
                      >
                        <Icon className="size-4" />
                        <span>{doc.title}</span>
                        <strong>{doc.kind === 'customer' && doc.closed ? (language === 'zh' ? '已归档' : 'Archived') : t(RESULT_LABEL_KEYS[doc.kind])}</strong>
                      </Command.Item>
                    )
                  })}
                </Command.Group>
              ) : null}
              {RESULT_GROUPS.map(({ kind, headingKey }) => {
                const groupHits = hits.filter((hit) => hit.kind === kind)
                if (groupHits.length === 0) return null
                const position = groupHits.findIndex(hit => activeResult === `${kind}:${hit.id}`) + 1
                const heading = (
                  <>
                    {t(headingKey)}
                    {position > 0 && groupHits.length > 1 && (
                      <span className="command-palette__position" aria-hidden="true">
                        <AppNumber value={position} /> / {groupHits.length}
                      </span>
                    )}
                  </>
                )
                return (
                  <Command.Group key={kind} value={kind} heading={heading} className="command-palette__group">
                    {groupHits.map((hit) => {
                      const label = hit.kind === 'customer' && hit.closed ? (language === 'zh' ? '已归档' : 'Archived') : hit.meta
                      const detail = [label, hit.snippet].filter(Boolean).join(' · ')
                      const Icon = kind === 'task' ? (hit.closed ? CircleCheck : Circle) : kind === 'note' ? FileText : kind === 'diary' ? NotebookPen : kind === 'customer' ? Users : FolderKanban
                      return (
                        <div className="command-hit" key={`${kind}:${hit.id}`}>
                        <Command.Item
                          value={`${kind}:${hit.id}`}
                          className={`command-palette__item command-palette__item--result${hit.closed ? ' is-closed' : ''}`}
                          onSelect={() => openHit(hit)}
                        >
                          <Icon className="size-4" />
                          <span>{hit.title}</span>
                          {detail && <strong className={hit.meta ? 'fg-reveal' : undefined}>{detail}</strong>}
                        </Command.Item>
                        {hit.task && !hit.closed && <button type="button" aria-label={(language==='zh'?'任务操作 · ':'Actions · ')+hit.title}
                          aria-pressed={activeResult === 'task:' + hit.id}
                          onKeyDown={keepButtonKeys}
                          onClick={event => {
                            userSelected.current = true
                            setActiveResult('task:' + hit.id)
                            if (event.detail === 0) {
                              const palette = event.currentTarget.closest('.command-palette')
                              requestAnimationFrame(() => palette?.querySelector<HTMLButtonElement>('.command-task-ops button')?.focus())
                            }
                          }}>•••</button>}
                        </div>
                      )
                    })}
                  </Command.Group>
                )
              })}

              {tripCtx ? (
                <>
                  <Command.Group heading={t('commandPalette.group.thisTrip')} className="command-palette__group">
                    {tripCtx.sections.filter((section) => matches(`${t('commandPalette.goTo', { name: section.label })} ${section.label}`)).map((section) => (
                      <Command.Item
                        key={`section:${section.id}`}
                        value={`${t('commandPalette.goTo', { name: section.label })} Go to ${section.label}`}
                        className="command-palette__item"
                        onSelect={() => run(() => tripCtx.scrollToSection(section.id))}
                      >
                        <Compass className="size-4" />
                        <span>{t('commandPalette.goTo', { name: section.label })}</span>
                      </Command.Item>
                    ))}
                    {VIEW_OPTIONS.filter((view) => matches(`${t(view.labelKey)} ${view.id} view`)).map((view) => {
                      const Icon = view.icon
                      return (
                        <Command.Item
                          key={`view:${view.id}`}
                          value={`${t(view.labelKey)} Switch to ${view.id} view`}
                          className="command-palette__item"
                          onSelect={() => run(() => tripCtx.switchItineraryView(view.id))}
                        >
                          <Icon className="size-4" />
                          <span>{t(view.labelKey)}</span>
                        </Command.Item>
                      )
                    })}
                    {tripCtx.trip.itinerary.filter((day) => matches(`${t('commandPalette.addActivity', { n: day.day })} ${day.label} day ${day.day}`)).map((day) => (
                      <Command.Item
                        key={`add:${day.day}`}
                        value={`add:${day.day}`}
                        className="command-palette__item"
                        onSelect={() => run(() => tripCtx.addActivity(day.day))}
                      >
                        <Plus className="size-4" />
                        <span>{t('commandPalette.addActivity', { n: day.day })}</span>
                        <strong>{day.label}</strong>
                      </Command.Item>
                    ))}
                    {matches(`${t('commandPalette.exportPdf')} Export trip as PDF`) ? <Command.Item
                      value={`${t('commandPalette.exportPdf')} Export trip as PDF`}
                      className="command-palette__item"
                      onSelect={() => run(() => tripCtx.exportPdf())}
                    >
                      <FileDown className="size-4" />
                      <span>{t('commandPalette.exportPdf')}</span>
                    </Command.Item> : null}
                    {matches(`${t('commandPalette.exportIcal')} Export trip as iCal ics calendar`) ? <Command.Item
                      value={`${t('commandPalette.exportIcal')} Export trip as iCal ics calendar`}
                      className="command-palette__item"
                      onSelect={() => run(() => tripCtx.exportIcal())}
                    >
                      <CalendarPlus className="size-4" />
                      <span>{t('commandPalette.exportIcal')}</span>
                    </Command.Item> : null}
                    {matches(`${t('commandPalette.deleteTrip')} Delete this trip`) ? <Command.Item
                      value={`${t('commandPalette.deleteTrip')} Delete this trip`}
                      className="command-palette__item"
                      onSelect={() => run(() => tripCtx.deleteTrip())}
                    >
                      <Trash2 className="size-4" />
                      <span>{t('commandPalette.deleteTrip')}</span>
                    </Command.Item> : null}
                  </Command.Group>
                </>
              ) : null}

              {otherTrips.length > 0 ? (
                <Command.Group heading={t('commandPalette.group.trips')} className="command-palette__group">
                  {otherTrips.map((trip) => (
                    <Command.Item
                      key={`trip:${trip.id}`}
                      value={`Open trip ${trip.title} ${trip.destination}`}
                      className="command-palette__item"
                      onSelect={() => run(() => navigate(buildTripDetailRoute(trip.id)))}
                    >
                      <MapPin className="size-4" />
                      <span>{trip.title}</span>
                      {trip.destination ? <strong>{trip.destination}</strong> : null}
                    </Command.Item>
                  ))}
                </Command.Group>
              ) : null}

              {!tripCtx && !trimmed && <CommandQuickActions needle={needle} timer={timer} pending={pending} run={runQuick} />}
              {visibleActions.length > 0 ? (
                <Command.Group heading={t('commandPalette.group.navigate')} className="command-palette__group">
                  {visibleActions.map((action) => {
                    const Icon = action.icon
                    return (
                      <Command.Item
                        key={action.id}
                        value={`${t(action.labelKey)} ${action.keywords}`}
                        className="command-palette__item"
                        onSelect={() => run(() => navigate(action.to))}
                      >
                        <Icon className="size-4" />
                        <span>{t(action.labelKey)}</span>
                      </Command.Item>
                    )
                  })}
                </Command.Group>
              ) : null}
              {!tripCtx && trimmed && <CommandQuickActions needle={needle} timer={timer} pending={pending} run={runQuick} />}
              {trimmed && loadState === 'ready' && !hits.length && (
                <span className="command-palette__empty fg-reveal" role="status">{t('commandPalette.noMatches')}</span>
              )}
              {trimmed && loadState === 'ready' && (
                <Command.Item
                  value={`create-task:${trimmed}`}
                  className="command-palette__item command-palette__item--create fg-action"
                  aria-busy={creatingQuery === trimmed}
                  disabled={Boolean(creatingQuery)}
                  onSelect={() => {
                    if (isGated) onOpenChange(false)
                    requireAuth(() => void createTask())
                  }}
                >
                  <Plus className="size-4" />
                  <span>{t('commandPalette.createTask')}</span>
                  <strong>“{trimmed}”</strong>
                </Command.Item>
              )}
            </Command.List>
            {taskHit && (
              <div className="command-palette__actions fg-reveal">
                <CommandTaskActions timer={timer} key={taskHit.id} task={taskHit} close={() => {
                  if (inputRef.current?.value.trim() === trimmed) onOpenChange(false)
                }} />
              </div>
            )}
            <div className="command-palette__footer" aria-hidden="true">
              <span><kbd>↑</kbd><kbd>↓</kbd>{t('commandPalette.choose')}</span>
              <span><kbd>↵</kbd>{t('commandPalette.confirm')}</span>
              <span><kbd>Esc</kbd>{t('commandPalette.dismiss')}</span>
            </div>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export default CommandPalette
