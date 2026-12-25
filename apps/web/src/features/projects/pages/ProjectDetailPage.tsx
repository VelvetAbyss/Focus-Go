import { AppNumber } from '../../../shared/ui/AppNumber'
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import {
  Archive, ArrowLeft, ChevronDown, ClipboardList, FileText,
  Mail, Pencil, Phone, Plus, Search,
  Trash2, Users, Zap, CalendarDays, User,
} from 'lucide-react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import ProjectInsights from '../components/ProjectInsights'
import { useSyncDataRefresh } from '../../../data/sync/service'
import { cn } from '@/lib/utils'
import { Dialog as MemberDialog, DialogContent } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { navigateTabs } from '../../../shared/ui/tabNavigation'
import { useMotionPreference } from '../../../shared/prefs/useMotionPreference'
import { Input } from '@/components/ui/input'
import { EditableText } from '@/components/ui/EditableText'
import Dialog from '../../../shared/ui/Dialog'
import { Popover, PopoverContent, PopoverTrigger } from '../../../shared/ui/popover'
import { tasksRepo } from '../../../data/repositories/tasksRepo'
import { projectPeopleRepo } from '../../../data/repositories/projectPeopleRepo'
import { projectNoteLinksRepo } from '../../../data/repositories/projectNoteLinksRepo'
import { projectsRepo, projectTagName } from '../../../data/repositories/projectsRepo'
import { notesRepo } from '../../../data/repositories/notesRepo'
import type { NoteItem, ProjectHealth, ProjectItem, ProjectPerson, ProjectStatus, TaskItem } from '../../../data/models/types'
import { ROUTES } from '../../../app/routes/routes'
import { PersonForm, ProjectFormDialog } from '../components/ProjectDialogs'
import PersonProfile from '../components/PersonProfileDialog'
import { currentProjectTab, projectScrollContainer, recallProjectList, rememberProjectList } from '../projectListContext'
import ProjectPager from '../components/ProjectPager'
import ProjectGantt from '../components/ProjectGantt'
import Avatar from '../../../shared/ui/Avatar'
import { summarizeProject } from '../domain/projectSummary'
import { useProjectsI18n } from '../projectsI18n'
import TaskDrawer from '../../tasks/TaskDrawer'
import TasksBoard from '../../tasks/TasksBoard'
import { emitTasksChanged, subscribeTasksChanged } from '../../tasks/taskSync'
import { createProjectTask } from '../../tasks/application/taskActions'
import { isTaskDone, isTaskOverdue } from '../../tasks/domain/taskRules'
import { DURATION, EASE_OUT } from '../../../shared/motion/tokens'
import { ROLE } from '../../../shared/design/tokens'
import { rememberCurrentUserRecentCommandTarget } from '../../../shared/ui/recentCommandTargets'
import { buildNoteRouteWithReturn } from '../../../shared/navigation/returnPath'
import '../projects.css'

type ProjectTab = 'overview' | 'tasks' | 'timeline' | 'people' | 'notes'
const PROJECT_STATUS_OPTIONS: ProjectStatus[] = ['planning', 'active', 'blocked', 'done', 'archived']

const STATUS_LABEL_KEYS: Record<ProjectStatus, 'statusPlanning' | 'statusActive' | 'statusBlocked' | 'statusDone' | 'statusArchived'> = {
  planning: 'statusPlanning',
  active: 'statusActive',
  blocked: 'statusBlocked',
  done: 'statusDone',
  archived: 'statusArchived',
}
type TimelineMode = 'week' | 'month' | 'year'

import ProgressRing from '../../../shared/ui/ProgressRing'
import { appIntlLocale } from '../../../shared/i18n/format'

// ── Animation variants ────────────────────────────────────────
const stagger = {
  hidden: {},
  show: { transition: { staggerChildren: 0.055 } },
}
const slideUp = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: DURATION.slow, ease: EASE_OUT } },
}
const tabContent = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: DURATION.medium, ease: EASE_OUT } },
  exit: { opacity: 0, y: -6, transition: { duration: DURATION.base } },
}

// "15:50" today, otherwise "9月24日 15:50": seconds and the year are noise in an activity list.
const formatActivityTime = (time: number) => {
  const date = new Date(time)
  const locale = appIntlLocale()
  const clock = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false })
  if (date.toDateString() === new Date().toDateString()) return clock
  return `${date.toLocaleDateString(locale, { month: 'short', day: 'numeric' })} ${clock}`
}

const notesScrollContainer = () => projectScrollContainer(document.querySelector('.pd-page .pd-body'))

// ── Main component ────────────────────────────────────────────
const ProjectDetailPage = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const { projectId } = useParams()
  const [params, setParams] = useSearchParams()
  const listKey = params.get('list')
  const list = recallProjectList(listKey)
  const fromList = !!(listKey && projectId && list && list.ids.includes(projectId))
  const returnState = fromList ? { projectList: listKey } : null
  useEffect(() => {
    if (fromList && list.projectId !== projectId) {
      rememberProjectList(listKey, { ...list, projectId })
    }
  }, [fromList, list, listKey, projectId])
  const i18n = useProjectsI18n()
  const { reduceMotion } = useMotionPreference()
  const tabsRef = useRef<HTMLDivElement>(null)
  const unlinkTrigger = useRef<HTMLButtonElement | null>(null)
  const [unlinkNote, setUnlinkNote] = useState<NoteItem | null>(null)
  const [confirmUnlink, setConfirmUnlink] = useState(false)
  const [unlinking, setUnlinking] = useState(false)
  const [unlinkFailed, setUnlinkFailed] = useState(false)

  const [project, setProject] = useState<ProjectItem | null>(null)
  const activeProjectId = project?.id ?? null

  useEffect(() => {
    if (activeProjectId) rememberCurrentUserRecentCommandTarget({ kind: 'project', id: activeProjectId })
  }, [activeProjectId])
  const [people, setPeople] = useState<ProjectPerson[]>([])
  const [externalTasks, setExternalTasks] = useState<TaskItem[]>([])
  const [tasks, setTasks] = useState<TaskItem[]>([])
  const [notes, setNotes] = useState<Array<{ note: NoteItem }>>([])
  const [loading, setLoading] = useState(true)

  const [editingProject, setEditingProject] = useState<ProjectItem | null>(null)
  const [member, setMember] = useState<{ open: boolean; person: ProjectPerson | null; editing: boolean }>({
    open: false, person: null, editing: false,
  })
  const selectedMember = member.editing ? member.person
    : people.find(person => person.id === member.person?.id) ?? member.person
  const [savingMember, setSavingMember] = useState(false)
  const memberOpener = useRef<HTMLButtonElement | null>(null)
  const memberTask = useRef(false)
  const openMember = (trigger: HTMLButtonElement, person: ProjectPerson | null) => {
    memberOpener.current = trigger
    setMember({ open: true, person, editing: !person })
  }
  const closeMember = () => {
    if (savingMember) return
    setMember(current => current.editing && current.person
      ? { ...current, editing: false }
      : { ...current, open: false })
  }
  const restoreMemberFocus = () => {
    const card = member.person && document.querySelector<HTMLButtonElement>(`[data-member-id="${CSS.escape(member.person.id)}"]`)
    const target = card ?? memberOpener.current
    if (!target?.isConnected) return
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [drawerTask, setDrawerTask] = useState<TaskItem | null>(null)
  const lastLinkedTaskIdRef = useRef<string | null>(null)
  const [allProjects, setAllProjects] = useState<ProjectItem[]>([])
  const [timelineMode, setTimelineMode] = useState<TimelineMode>('month')
  const notesSearchRef = useRef<HTMLInputElement>(null)
  const notesQuery = params.get('q') ?? ''
  const setNotesQuery = (value: string) => {
    setParams(current => {
      const next = new URLSearchParams(current)
      if (value) next.set('q', value)
      else next.delete('q')
      return next
    }, { replace: true })
  }
  const [showFocusCardPulse, setShowFocusCardPulse] = useState(false)

  // First-visit affordance: pulse the "next step" card for 2s so users discover
  // that those fields are inline-editable. Suppress on subsequent visits in the
  // same browser session.
  useEffect(() => {
    if (!projectId) return
    if (typeof window === 'undefined') return
    const key = `pd_focus_pulse_seen:${projectId}`
    if (window.sessionStorage.getItem(key)) return
    setShowFocusCardPulse(true)
    window.sessionStorage.setItem(key, '1')
    const timer = window.setTimeout(() => setShowFocusCardPulse(false), 2400)
    return () => window.clearTimeout(timer)
  }, [projectId])

  const TABS: Array<{ key: ProjectTab; label: string; Icon: React.FC<{ size?: number; strokeWidth?: number }> }> = useMemo(() => [
    { key: 'overview', label: i18n.tabs.overview, Icon: Zap },
    { key: 'tasks', label: i18n.tabs.tasks, Icon: ClipboardList },
    { key: 'timeline', label: i18n.tabs.timeline, Icon: CalendarDays },
    { key: 'people', label: i18n.tabs.people, Icon: Users },
    { key: 'notes', label: i18n.tabs.notes, Icon: FileText },
  ], [i18n])

  const tab = TABS.find(item => item.key === params.get('tab'))?.key ?? 'overview'

  const HEALTH_CONFIG: Record<ProjectHealth, { label: string; cls: string }> = useMemo(() => ({
    'on-track': { label: i18n.health.onTrack, cls: 'pd-badge pd-badge--green' },
    'at-risk': { label: i18n.health.atRisk, cls: 'pd-badge pd-badge--amber' },
    blocked: { label: i18n.health.blocked, cls: 'pd-badge pd-badge--red' },
  }), [i18n])

  const load = useCallback(async () => {
    if (!projectId) return
    setLoading(true)
    const [nextProject, nextPeople, nextTasks, nextNotes] = await Promise.all([
      projectsRepo.getById(projectId),
      projectPeopleRepo.listByProject(projectId),
      tasksRepo.list(),
      projectNoteLinksRepo.listByProject(projectId),
    ])
    setProject(nextProject)
    setPeople(nextPeople)
    setExternalTasks(nextTasks.filter(t=>t.projectId!==projectId))
    setTasks(nextTasks.filter((t) => t.projectId === projectId))
    setNotes(nextNotes)
    setLoading(false)
  }, [projectId])

  useEffect(() => { void load() }, [load])
  useSyncDataRefresh(() => {
    if (projectId) void load()
  }, ['projectPeople', 'tasks'])

  useEffect(() => {
    const strip = tabsRef.current
    const active = strip?.querySelector<HTMLElement>('[aria-selected=true]')
    if (!strip || !active || strip.scrollWidth <= strip.clientWidth) return
    const bounds = strip.getBoundingClientRect()
    const item = active.getBoundingClientRect()
    if (item.left < bounds.left) strip.scrollLeft += item.left - bounds.left
    else if (item.right > bounds.right) strip.scrollLeft += item.right - bounds.right
  }, [tab, loading])

  useEffect(() => {
    if (loading) return
    const id = params.get('task')
    if (!id) {
      if (lastLinkedTaskIdRef.current) setDrawerTask(null)
      lastLinkedTaskIdRef.current = null
      return
    }
    lastLinkedTaskIdRef.current = id
    const task = tasks.find((item) => item.id === id)
    if (task) setDrawerTask(task)
    else {
      setDrawerTask(null)
      setParams((current) => {
        const next = new URLSearchParams(current)
        next.delete('task')
        return next
      }, { replace: true })
    }
  }, [loading, params, setParams, tasks])

  useEffect(() => {
    if (loading || tab !== 'notes' || !projectId) return
    const key = `focusgo.project-notes-scroll:${projectId}`
    const focusKey = `focusgo.project-notes-focus:${projectId}`
    const saved = window.sessionStorage.getItem(key)
    const focusId = window.sessionStorage.getItem(focusKey)
    if (saved === null && focusId === null) return
    window.sessionStorage.removeItem(key)
    window.sessionStorage.removeItem(focusKey)
    const frame = window.requestAnimationFrame(() => {
      const container = notesScrollContainer()
      if (container && saved !== null) container.scrollTop = Number(saved) || 0
      if (focusId) {
        const target = Array.from(document.querySelectorAll<HTMLButtonElement>('.pd-note-card__open'))
          .find((button) => button.dataset.noteId === focusId)
        target?.focus({ preventScroll: true })
        // Editing a note can move it to the top of the list.
        if (target && container) {
          const item = target.getBoundingClientRect()
          const bounds = container.getBoundingClientRect()
          if (item.bottom <= bounds.top || item.top >= bounds.bottom) {
            target.scrollIntoView({ block: 'nearest', behavior: 'instant' })
          }
        }
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [loading, projectId, tab])

  useEffect(() => {
    void projectsRepo.list().then(setAllProjects)
  }, [projectId])

  useEffect(() => {
    return subscribeTasksChanged(() => {
      void load()
      void projectsRepo.list().then(setAllProjects)
    })
  }, [load, projectId])

  const openNewTask = async () => {
    if (tab === 'tasks') {
      const input = document.querySelector<HTMLInputElement>('.pd-page .tasks-fg__input')
      if (input) { input.focus(); return }
    }
    if (!projectId) return
    const created = await createProjectTask({
      title: i18n.dialog.taskTitlePlaceholder ?? 'New task',
      status: 'todo',
      priority: null,
      projectId,
      tags: [],
      subtasks: [],
      collaboratorIds: [],
      dependencyTaskIds: [],
      blockedByTaskIds: [],
      isBlocked: false,
    })
    emitTasksChanged('project-detail:create-task')
    setTasks((prev) => [...prev, created])
    setDrawerTask(created)
  }

  const handleTaskUpdated = (updated: TaskItem) => {
    setTasks((prev) => {
      const exists = prev.some((task) => task.id === updated.id)
      if (updated.projectId !== projectId) {
        return prev.filter((task) => task.id !== updated.id)
      }
      if (!exists) return [...prev, updated]
      return prev.map((task) => (task.id === updated.id ? updated : task))
    })
    setDrawerTask((prev) => (prev?.id === updated.id ? updated : prev))
  }

  const handleTaskDeleted = (id: string) => {
    setTasks((prev) => prev.filter((task) => task.id !== id))
    setDrawerTask((prev) => (prev?.id === id ? null : prev))
  }

  const ownerMap = useMemo(() => new Map(people.map((p) => [p.id, p.name] as const)), [people])

  const overdueCount = useMemo(() => {
    return tasks.filter((task) => isTaskOverdue(task)).length
  }, [tasks])

  const activeCount = useMemo(() => tasks.filter((t) => t.status === 'doing').length, [tasks])
  const completedCount = useMemo(() => tasks.filter(isTaskDone).length, [tasks])

  const activity = useMemo(() => {
    const items = [
      ...tasks.map((t) => ({
        id: `task:${t.id}`,
        title: isTaskDone(t)
          ? i18n.t(i18n.detail.activityTaskCompleted, { title: t.title })
          : i18n.t(i18n.detail.activityTaskUpdated, { title: t.title }),
        createdAt: t.updatedAt,
      })),
      ...people.map((p) => ({
        id: `person:${p.id}`,
        title: i18n.t(i18n.detail.activityTeamMember, { name: p.name }),
        createdAt: p.updatedAt,
      })),
      ...notes.map(({ note }) => ({
        id: `note:${note.id}`,
        title: i18n.t(i18n.detail.activityNoteLinked, { title: note.title }),
        createdAt: note.updatedAt,
      })),
    ]
    return items.sort((a, b) => b.createdAt - a.createdAt).slice(0, 8)
  }, [notes, people, tasks, i18n])

  const visibleNotes = useMemo(
    () => notes.filter(({ note }) => note.title.toLowerCase().includes(notesQuery.trim().toLowerCase())),
    [notes, notesQuery],
  )

  const openNote = (noteId: string) => {
    if (projectId) {
      window.sessionStorage.setItem(`focusgo.project-notes-scroll:${projectId}`, String(notesScrollContainer()?.scrollTop ?? 0))
      window.sessionStorage.setItem(`focusgo.project-notes-focus:${projectId}`, noteId)
    }
    navigate(buildNoteRouteWithReturn(noteId, `${location.pathname}${location.search}`))
  }

  if (loading && project?.id !== projectId && !editingProject) {
    return (
      <section className="pd-page">
        <div className="pd-loading">
          <motion.div className="pd-loading__pulse" animate={reduceMotion ? undefined : { opacity: [0.4, 1, 0.4] }} transition={{ duration: 1.6, repeat: Infinity }} />
          <p>{i18n.detail.loading}</p>
        </div>
      </section>
    )
  }

  if (!project) {
    return (
      <section className="pd-page">
        <div className="project-empty-state">
          <h2>{i18n.detail.notFound}</h2>
          <Link to={ROUTES.PROJECTS} state={returnState} className="pd-back"><ArrowLeft size={15} />{i18n.detail.back}</Link>
        </div>
      </section>
    )
  }

  const hCfg = HEALTH_CONFIG[project.health]
  const step = fromList && Math.abs(location.state?.projectStep) === 1 ? location.state.projectStep : 0
  const tabMotion = {
    variants: tabContent,
    initial: reduceMotion ? false as const : 'hidden',
    animate: 'show',
    exit: reduceMotion ? undefined : 'exit',
  }

  return (
    <section className="pd-page">
      {/* ── Hero ──────────────────────────────────────────────── */}
      <motion.header
        className="pd-hero"
        initial={reduceMotion || step ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: DURATION.slow }}
      >
        {/* Top nav */}
        <div className="pd-hero__topbar">
          <div className="pd-project-nav">
            <Link to={ROUTES.PROJECTS} state={returnState} className="pd-back">
              <ArrowLeft size={15} strokeWidth={2.2} />
              <span>{i18n.detail.back}</span>
            </Link>
            {fromList && list.ids.length > 1 && (
              <ProjectPager listKey={listKey} ids={list.ids} projectId={projectId} projects={allProjects} />
            )}
          </div>
          <div className="pd-hero__actions">
            <button type="button" className="pd-icon-btn" title={i18n.detail.editTitle} onClick={() => setEditingProject(project)}>
              <Pencil size={15} strokeWidth={2} />
              <span>{i18n.detail.edit}</span>
            </button>
            <details className="project-actions"><summary aria-label={i18n.page.moreActions}>•••</summary>
              <div>
            <button
              type="button"
              className="pd-icon-btn"
              title={i18n.detail.archiveTitle}
              onClick={() => void projectsRepo.archive(project.id).then(load)}
            >
              <Archive size={15} strokeWidth={2} />
              <span>{i18n.detail.archive}</span>
            </button>
            <button
              type="button"
              className="pd-icon-btn pd-icon-btn--danger"
              title={i18n.detail.deleteTitle}
              onClick={() => setDeleteDialogOpen(true)}
            >
              <Trash2 size={15} strokeWidth={2} />
              <span>{i18n.detail.delete}</span>
            </button>
              </div>
            </details>
            <button type="button" className="pd-btn pd-btn--primary" onClick={() => void openNewTask()}>
              <Plus size={15} strokeWidth={2.2} />
              {i18n.detail.addTask}
            </button>
          </div>
        </div>

        {/* Main hero content */}
        <motion.div
          className="pd-hero__content"
          variants={stagger}
          initial={reduceMotion || step ? false : 'hidden'}
          animate="show"
          data-step={reduceMotion ? undefined : step}
        >
          <div className="pd-hero__info">
            <motion.div variants={slideUp} className="pd-hero__title-row">
              <h1 className="pd-hero__title">{project.title}</h1>
              <span className={hCfg.cls}>{hCfg.label}</span>
              {project.priority ? (
                <span className={`pd-priority pd-priority--${project.priority}`}>
                  {i18n.filter[project.priority]}
                </span>
              ) : null}
            </motion.div>

            <motion.p variants={slideUp} className="pd-hero__desc">
              {project.goal || project.description || i18n.detail.noDescription}
            </motion.p>

            <motion.div variants={slideUp} className="pd-hero__meta">
              {/* Owner picker */}
              <Popover>
                <PopoverTrigger asChild>
                  <button type="button" className="pd-meta-chip pd-meta-chip--btn">
                    <User size={12} />
                    {project.ownerId ? (ownerMap.get(project.ownerId) ?? i18n.detail.unassigned) : i18n.detail.unassigned}
                    <ChevronDown size={10} className="pd-meta-chip__chevron" />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-48 p-1.5" align="start">
                  <button
                    type="button"
                    className={`pd-meta-picker-option${!project.ownerId ? ' is-active' : ''}`}
                    onClick={() => void projectsRepo.update(project.id, { ownerId: undefined }).then(load)}
                  >
                    {i18n.detail.unassigned}
                  </button>
                  {people.map((person) => (
                    <button
                      key={person.id}
                      type="button"
                      className={`pd-meta-picker-option${project.ownerId === person.id ? ' is-active' : ''}`}
                      onClick={() => void projectsRepo.update(project.id, { ownerId: person.id }).then(load)}
                    >
                      {person.name}
                    </button>
                  ))}
                </PopoverContent>
              </Popover>

              {/* Date range — click opens edit dialog */}
              <button
                type="button"
                className="pd-meta-chip pd-meta-chip--btn"
                onClick={() => setEditingProject(project)}
              >
                <CalendarDays size={12} />
                {(project.startDate || project.dueDate)
                  ? `${project.startDate ?? '—'} → ${project.dueDate ?? '—'}`
                  : i18n.detail.setDates}
                <ChevronDown size={10} className="pd-meta-chip__chevron" />
              </button>

              {/* Status picker */}
              <Popover>
                <PopoverTrigger asChild>
                  <button type="button" className="pd-meta-chip pd-meta-chip--status pd-meta-chip--btn">
                    {i18n.status[project.status]}
                    <ChevronDown size={10} className="pd-meta-chip__chevron" />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-44 p-1.5" align="start">
                  {PROJECT_STATUS_OPTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={`pd-meta-picker-option pd-meta-picker-option--status-${s}${project.status === s ? ' is-active' : ''}`}
                      onClick={() => void projectsRepo.update(project.id, { status: s }).then(load)}
                    >
                      {i18n.dialog[STATUS_LABEL_KEYS[s]]}
                    </button>
                  ))}
                </PopoverContent>
              </Popover>
            </motion.div>
          </div>

          {/* Progress ring + quick stats */}
          <motion.div variants={slideUp} className="pd-hero__ring-section">
            <ProgressRing
              progress={project.progress}
              size={100}
              animate={!reduceMotion && !step}
              label={i18n.t(i18n.detail.progressComplete, { progress: project.progress })}
            />
            <div className="pd-hero__quickstats">
              <div className="pd-qstat">
                <strong><AppNumber value={tasks.length} /></strong>
                <span>{i18n.detail.statTotal}</span>
              </div>
              <div className="pd-qstat pd-qstat--green">
                <strong><AppNumber value={completedCount} /></strong>
                <span>{i18n.detail.statDone}</span>
              </div>
              <div className="pd-qstat pd-qstat--blue">
                <strong><AppNumber value={activeCount} /></strong>
                <span>{i18n.detail.statActive}</span>
              </div>
              {overdueCount > 0 ? (
                <div className="pd-qstat pd-qstat--red">
                  <strong><AppNumber value={overdueCount} /></strong>
                  <span>{i18n.detail.statOverdue}</span>
                </div>
              ) : null}
            </div>
          </motion.div>
        </motion.div>

        {/* Tabs */}
        <div ref={tabsRef} className="pd-tabs" role="tablist" onKeyDown={navigateTabs} aria-label={i18n.detail.projectSections}>
          {TABS.map(({ key, label, Icon }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              tabIndex={tab === key ? 0 : -1}
              className={`pd-tab${tab === key ? ' pd-tab--active' : ''}`}
              onClick={() => {
                if (key !== currentProjectTab()) setParams(fromList ? { tab: key, list: listKey } : { tab: key })
              }}
            >
              <Icon size={14} strokeWidth={2} />
              {label}
              {tab === key ? (
                <motion.span
                  layoutId={reduceMotion ? undefined : 'pd-tab-indicator'}
                  className="pd-tab__indicator"
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                />
              ) : null}
            </button>
          ))}
        </div>
      </motion.header>

      {/* ── Body ──────────────────────────────────────────────── */}
      <div className="pd-body">
        <AnimatePresence mode="wait" initial={false}>
          {/* ── OVERVIEW ──────────────────────────────────────── */}
          {tab === 'overview' ? (
            <motion.div key="overview" {...tabMotion}>
              {/* Counts and the progress ring live in the header above; the overview starts
                  with what to do next instead of repeating them. */}
              <motion.article
                variants={slideUp}
                initial={reduceMotion ? false : "hidden"}
                animate="show"
                className={cn('pd-focus-card', !reduceMotion && showFocusCardPulse && 'pd-focus-card--pulse')}
              >
                <div className="pd-focus-card__main">
                  <p className="pd-focus-card__eyebrow">{i18n.detail.nextAction}</p>
                  <h2>
                    <EditableText
                      value={project.nextAction ?? ''}
                      placeholder={i18n.detail.nextActionDefault}
                      ariaLabel={i18n.detail.nextAction}
                      hint
                      hintLabel={i18n.detail.editHint}
                      onCommit={async (next) => {
                        await projectsRepo.update(project.id, { nextAction: next })
                        const refreshed = await projectsRepo.getById(project.id)
                        if (refreshed) setProject(refreshed)
                      }}
                    />
                  </h2>
                  <p>
                    <EditableText
                      value={project.riskSummary ?? ''}
                      placeholder={overdueCount > 0
                        ? i18n.t(i18n.detail.overdueWarning, { count: overdueCount })
                        : i18n.detail.noRisks}
                      multiline
                      ariaLabel={i18n.detail.noRisks}
                      hint
                      hintLabel={i18n.detail.editHint}
                      onCommit={async (next) => {
                        await projectsRepo.update(project.id, { riskSummary: next })
                        const refreshed = await projectsRepo.getById(project.id)
                        if (refreshed) setProject(refreshed)
                      }}
                    />
                  </p>
                </div>
              </motion.article>

              <ProjectInsights tasks={tasks} external={externalTasks} people={people} open={setDrawerTask} />

              {/* Activity feed */}
              <motion.article
                className="pd-activity"
                initial={reduceMotion ? false : { opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: DURATION.slow, delay: 0.2 }}
              >
                <h3 className="pd-activity__heading">{i18n.detail.recentActivity}</h3>
                {activity.length === 0 ? (
                  <p className="pd-muted">{i18n.detail.noActivity}</p>
                ) : (
                  <div className="pd-activity__list">
                    {activity.map((item, idx) => (
                      <motion.div
                        key={item.id}
                        className="pd-activity__item"
                        initial={reduceMotion ? false : { opacity: 0, x: -8 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: 0.25 + idx * 0.04, duration: DURATION.medium }}
                      >
                        <span className="pd-activity__bar" aria-hidden />
                        <div className="pd-activity__text">
                          <p>{item.title}</p>
                          <time>{formatActivityTime(item.createdAt)}</time>
                        </div>
                      </motion.div>
                    ))}
                  </div>
                )}
              </motion.article>
            </motion.div>
          ) : null}

          {/* ── TASKS ─────────────────────────────────────────── */}
          {tab === 'tasks' ? (
            <motion.div
              key="tasks"
              {...tabMotion}
              className="pd-tab-fill"
            >
              <TasksBoard asCard={false} topView="board" scope={{ kind: 'project', projectId: project.id }} />
            </motion.div>
          ) : null}

          {/* ── TIMELINE ──────────────────────────────────────── */}
          {tab === 'timeline' ? (
            <motion.div
              key="timeline"
              {...tabMotion}
              className="pd-tab-fill"
            >
              <div className="pd-section-header">
                <h2 className="pd-section-title">{i18n.detail.timeline}</h2>
                {tasks.some(task => task.startDate || task.endDate || task.dueDate) && <div className="pd-toggle">
                  <button
                    type="button"
                    className={`pd-toggle__btn${timelineMode === 'week' ? ' pd-toggle__btn--active' : ''}`}
                    onClick={() => setTimelineMode('week')}
                  >{i18n.detail.week}</button>
                  <button
                    type="button"
                    className={`pd-toggle__btn${timelineMode === 'month' ? ' pd-toggle__btn--active' : ''}`}
                    onClick={() => setTimelineMode('month')}
                  >{i18n.detail.month}</button>
                  <button
                    type="button"
                    className={`pd-toggle__btn${timelineMode === 'year' ? ' pd-toggle__btn--active' : ''}`}
                    onClick={() => setTimelineMode('year')}
                  >{i18n.detail.year}</button>
                </div>}
              </div>

              {!tasks.some(task => task.startDate || task.endDate || task.dueDate) ? (
                <div className="pd-empty-inline">
                  <p>{i18n.detail.noTasksScheduled} · {tasks.length}</p>
                  <button className="pd-btn pd-btn--primary" type="button" onClick={() => tasks.length ? setDrawerTask(tasks[0]) : void openNewTask()}>
                    {tasks.length ? i18n.page.scheduleTask : i18n.detail.addTask}
                  </button>
                </div>
              ) : (
                <ProjectGantt
                  tasks={tasks}
                  projectColor={project.color}
                  viewMode={timelineMode}
                  onTaskClick={(task) => setDrawerTask(task)}
                  onEmptySlotClick={async (date) => {
                    if (!projectId) return
                    const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
                    const created = await createProjectTask({
                      title: i18n.dialog.taskTitlePlaceholder ?? 'New task',
                      status: 'todo',
                      priority: null,
                      projectId,
                      tags: [],
                      subtasks: [],
                      collaboratorIds: [],
                      dependencyTaskIds: [],
                      blockedByTaskIds: [],
                      isBlocked: false,
                      startDate: iso,
                      dueDate: iso,
                    })
                    emitTasksChanged('project-detail:create-task-on-day')
                    setTasks((prev) => [...prev, created])
                    setDrawerTask(created)
                  }}
                />
              )}
            </motion.div>
          ) : null}

          {/* ── PEOPLE ────────────────────────────────────────── */}
          {tab === 'people' ? (
            <motion.div key="people" {...tabMotion}>
              <div className="pd-section-header">
                <h2 className="pd-section-title">{i18n.detail.team} <span className="pd-count"><AppNumber aria-label={String(people.length)} value={people.length} /></span></h2>
                <button
                  type="button"
                  hidden={people.length === 0}
                  className="pd-btn pd-btn--primary"
                  onClick={event => openMember(event.currentTarget, null)}
                >
                  <Plus size={14} /> {i18n.detail.addPerson}
                </button>
              </div>

              <motion.div className="pd-people-grid pd-people-grid--cards" variants={stagger} initial={reduceMotion ? false : "hidden"} animate="show">
                {people.map((person) => {
                  const linkedCount = tasks.filter(
                    (t) => t.ownerId === person.id || t.collaboratorIds?.includes(person.id),
                  ).length
                  return (
                    <motion.button
                      type="button"
                      aria-haspopup="dialog"
                      data-member-id={person.id}
                      key={person.id}
                      variants={slideUp}
                      className="pd-person-card"
                      style={{ '--member-color': ROLE[person.roleType] } as CSSProperties}
                      whileHover={reduceMotion ? undefined : { y: -2, transition: { duration: DURATION.fast } }}
                      onClick={event => openMember(event.currentTarget, person)}
                    >
                      <span className="pd-person-card__banner" />
                      <Avatar
                        alt=""
                        name={person.name}
                        blobHash={person.avatarBlobHash}
                        seed={person.avatarSeed ?? person.id}
                        size={64}
                        className="pd-person-card__avatar"
                      />
                      <span className="pd-person-card__body">
                        <span className="pd-person-card__name" title={person.name}>{person.name}</span>
                        <span className="pd-person-card__role">{i18n.roles[person.roleType]}</span>
                        <span className="pd-person-card__contact">
                          {person.email && <span title={person.email}><Mail size={12} />{person.email}</span>}
                          {person.phone && <span title={person.phone}><Phone size={12} />{person.phone}</span>}
                          {!person.email && !person.phone && <span>{i18n.detail.noContactInfo}</span>}
                        </span>
                        <span className="pd-person-card__footer">
                          <span className="pd-person-card__tasks-chip">
                            <strong>{linkedCount}</strong> {i18n.detail.tasks}
                          </span>
                        </span>
                      </span>
                    </motion.button>
                  )
                })}
                {people.length === 0 ? (
                  <div className="pd-empty-inline"><p>{i18n.detail.noTeamMembers}</p>
                    <button type="button" className="pd-btn pd-btn--primary" onClick={event => openMember(event.currentTarget, null)}>{i18n.detail.addPerson}</button>
                  </div>
                ) : null}
              </motion.div>
            </motion.div>
          ) : null}

          {/* ── NOTES ─────────────────────────────────────────── */}
          {tab === 'notes' ? (
            <motion.div key="notes" {...tabMotion}>
              <div className="pd-section-header pd-notes-header">
                <h2 className="pd-section-title">
                  {i18n.detail.notes} <span className="pd-count"><AppNumber aria-label={String(visibleNotes.length)} value={visibleNotes.length} /></span>
                </h2>
                <div className="pd-notes-toolbar">
                  <div className="pd-search">
                    <Search size={14} strokeWidth={2} />
                    <Input
                      ref={notesSearchRef}
                      value={notesQuery}
                      onChange={(e) => setNotesQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key !== 'Escape' || !notesQuery || e.nativeEvent.isComposing || e.keyCode === 229) return
                        e.stopPropagation()
                        setNotesQuery('')
                      }}
                      className="pd-search__input"
                      aria-label={i18n.detail.searchNotes}
                      placeholder={i18n.detail.searchNotes}
                    />
                  </div>
                  <button
                    type="button"
                    className="pd-btn pd-btn--primary"
                    onClick={async () => {
                      const created = await notesRepo.create({
                        title: project.title ? `${project.title.slice(0, 40)} · ${i18n.detail.notes}` : '',
                        contentMd: '',
                        collection: 'all-notes',
                        tags: [projectTagName(project.id)],
                      })
                      // Tag-based sync wires the link automatically on next read.
                      await load()
                      openNote(created.id)
                    }}
                  >
                    <Plus size={14} /> {i18n.detail.createNote}
                  </button>
                </div>
              </div>

              {visibleNotes.length === 0 && notes.length > 0 ? (
                <div className="pd-notes-empty">
                  <h3 className="pd-notes-empty__title" aria-live="polite">{i18n.detail.noMatchingNotes}</h3>
                  <button
                    type="button"
                    className="pd-btn pd-btn--ghost"
                    onClick={() => {
                      setNotesQuery('')
                      notesSearchRef.current?.focus()
                    }}
                  >
                    {i18n.page.clearSearch}
                  </button>
                </div>
              ) : visibleNotes.length === 0 ? (
                <div className="pd-notes-empty">
                  <h3 className="pd-notes-empty__title">{i18n.detail.notesEmptyTitle}</h3>
                  <p className="pd-notes-empty__hint">{i18n.detail.notesEmptyHint}</p>
                  <button
                    type="button"
                    className="pd-btn pd-btn--primary"
                    onClick={async () => {
                      const created = await notesRepo.create({
                        title: project.title ? `${project.title.slice(0, 40)} · ${i18n.detail.notes}` : '',
                        contentMd: '',
                        collection: 'all-notes',
                        tags: [projectTagName(project.id)],
                      })
                      await load()
                      openNote(created.id)
                    }}
                  >
                    <Plus size={14} /> {i18n.detail.createFirstNote}
                  </button>
                </div>
              ) : (
                <div className="pd-note-list pd-note-list--cards">
                  {visibleNotes.map(({ note }) => (
                    <motion.article
                      key={note.id}
                      className="pd-note-card"
                      whileHover={reduceMotion ? undefined : { y: -1, transition: { duration: DURATION.fast } }}
                    >
                      <button
                        type="button"
                        className="pd-note-card__open"
                        data-note-id={note.id}
                        onClick={() => openNote(note.id)}
                      >
                        <h3 className="pd-note-card__title">
                          {note.title?.trim() || i18n.detail.untitledNote}
                        </h3>
                        {note.excerpt ? (
                          <p className="pd-note-card__excerpt">{note.excerpt.replace(/(^|\s)(?:#{1,6}|[-*+])\s+/g, '$1').replace(/\*\*(.+?)\*\*/g, '$1')}</p>
                        ) : null}
                        <div className="pd-note-card__meta">
                          <time>
                            {new Date(note.updatedAt).toLocaleDateString(appIntlLocale(), {
                              year: 'numeric',
                              month: 'short',
                              day: 'numeric',
                            })}
                          </time>
                          {note.tags.filter((tag) => !tag.startsWith('project:')).slice(0, 2).map((tag) => (
                            <span key={tag} className="pd-note-card__tag">#{tag}</span>
                          ))}
                        </div>
                      </button>
                      <button
                        type="button"
                        className="pd-note-card__unlink"
                        title={i18n.detail.unlink}
                        aria-label={i18n.t(i18n.detail.unlinkNote, { title: note.title || i18n.detail.untitledNote })}
                        onClick={(event) => {
                          unlinkTrigger.current = event.currentTarget
                          setUnlinkFailed(false)
                          setUnlinkNote(note)
                          setConfirmUnlink(true)
                        }}
                      >
                        {i18n.detail.unlink}
                      </button>
                    </motion.article>
                  ))}
                </div>
              )}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      {/* ── Dialogs ───────────────────────────────────────────── */}
      <AlertDialog open={confirmUnlink} onOpenChange={open => { if (!open && !unlinking) setConfirmUnlink(false) }}>
        <AlertDialogContent onCloseAutoFocus={event => {
          event.preventDefault()
          const trigger = unlinkTrigger.current
          if (trigger?.isConnected) trigger.focus()
          else tabsRef.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus()
        }}>
          <AlertDialogHeader className="min-w-0">
            <AlertDialogTitle className="[overflow-wrap:anywhere]">
              {i18n.t(i18n.detail.unlinkNote, { title: unlinkNote?.title || i18n.detail.untitledNote })}
            </AlertDialogTitle>
            <AlertDialogDescription>{i18n.detail.unlinkHint}</AlertDialogDescription>
          </AlertDialogHeader>
          {unlinkFailed && <p role="alert">{i18n.detail.unlinkFailed}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={unlinking}>{i18n.detail.cancel}</AlertDialogCancel>
            <AlertDialogAction disabled={unlinking} onClick={async event => {
              event.preventDefault()
              if (!unlinkNote || unlinking) return
              setUnlinking(true)
              try {
                await projectNoteLinksRepo.remove(project.id, unlinkNote.id)
                setNotes(current => current.filter(({ note }) => note.id !== unlinkNote.id))
                setConfirmUnlink(false)
              } catch {
                setUnlinkFailed(true)
              } finally {
                setUnlinking(false)
              }
            }}>
              {i18n.detail.unlink}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ProjectFormDialog
        open={Boolean(editingProject)}
        project={editingProject ?? project}
        people={people}
        onClose={() => setEditingProject(null)}
        onAutoSave={async patch => {
          const updated = await projectsRepo.update(project.id, patch)
          if (!updated) throw new Error('Project no longer exists')
          setProject(current => current?.id === updated.id ? summarizeProject(updated, tasks) : current)
        }}
      />

      <MemberDialog open={member.open} onOpenChange={next => { if (!next) closeMember() }}>
        <DialogContent
          aria-describedby={undefined}
          className="pd-member-panel gap-0 p-0"
          data-reduce-motion={reduceMotion}
          closeLabel={i18n.dialog.closeForm}
          onEscapeKeyDown={event => {
            if (event.isComposing || event.keyCode === 229 || (event.target instanceof Element && event.target.matches('.pd-contact-picker__search'))) {
              event.preventDefault()
            }
          }}
          onCloseAutoFocus={event => {
            event.preventDefault()
            if (!memberTask.current) restoreMemberFocus()
          }}
        >
          {member.editing || !selectedMember ? (
            <PersonForm
              person={selectedMember}
              saving={savingMember}
              onClose={closeMember}
              onSubmit={async payload => {
                setSavingMember(true)
                try {
                  // A contact edit may have arrived from a second device
                  // while this dialog was open. Apply only the fields edited here.
                  const changes: Partial<typeof payload> = { ...payload }
                  if (member.person) {
                    for (const key of ['name', 'roleType', 'email', 'phone', 'note'] as const) {
                      if (changes[key] === (member.person[key] ?? '')) delete changes[key]
                    }
                  }
                  const saved = member.person
                    ? await projectPeopleRepo.update(member.person.id, changes)
                    : await projectPeopleRepo.create({ projectId: project.id, ...payload })
                  if (!saved) throw new Error('Member no longer exists')
                  setPeople(current => member.person ? current.map(p => p.id === saved.id ? saved : p) : [...current, saved])
                  setMember({ open: Boolean(member.person), person: saved, editing: !member.person })
                } finally { setSavingMember(false) }
              }}
            />
          ) : (
            <PersonProfile
              person={selectedMember}
              linkedTasks={tasks.filter(task => task.ownerId === selectedMember.id || task.collaboratorIds?.includes(selectedMember.id))}
              onRequestEdit={() => setMember({ ...member, person: selectedMember, editing: true })}
              onOpenTask={task => {
                memberTask.current = true
                closeMember()
                setDrawerTask(task)
              }}
            />
          )}
        </DialogContent>
      </MemberDialog>

      <TaskDrawer
        open={Boolean(drawerTask)}
        task={drawerTask}
        projects={allProjects}
        onClose={() => {
          setDrawerTask(null)
          if (memberTask.current) {
            memberTask.current = false
            restoreMemberFocus()
          }
          if (params.has('task')) setParams((current) => {
            const next = new URLSearchParams(current)
            next.delete('task')
            return next
          }, { replace: true })
        }}
        onUpdated={handleTaskUpdated}
        onDeleted={handleTaskDeleted}
      />
      <Dialog open={deleteDialogOpen} title={i18n.detail.deleteTitle} onClose={() => setDeleteDialogOpen(false)}>
        <div className="dialog__body">
          <p>{i18n.t(i18n.detail.deleteConfirm, { title: project.title })}</p>
          <div className="dialog__actions">
            <button type="button" className="pd-btn pd-btn--ghost" onClick={() => setDeleteDialogOpen(false)}>
              {i18n.detail.cancel}
            </button>
            <button
              type="button"
              className="pd-btn pd-btn--danger-ghost"
              onClick={async () => {
                await projectsRepo.remove(project.id)
                setDeleteDialogOpen(false)
                navigate(ROUTES.PROJECTS, { replace: true, state: returnState })
              }}
            >
              {i18n.detail.delete}
            </button>
          </div>
        </div>
      </Dialog>
    </section>
  )
}

export default ProjectDetailPage
