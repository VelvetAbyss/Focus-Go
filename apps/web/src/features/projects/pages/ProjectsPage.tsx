import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { ArrowRight, LayoutGrid, Plus, Rows3, RotateCcw, Search, StretchHorizontal, X } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useSyncDataRefresh } from '../../../data/sync/service'
import { db } from '../../../data/db'
import { projectsRepo } from '../../../data/repositories/projectsRepo'
import type { ProjectHealth, ProjectItem, ProjectPerson } from '../../../data/models/types'
import { resolveProjectColor } from '../../../shared/design/tokens'
import { useMotionPreference } from '../../../shared/prefs/useMotionPreference'
import { DURATION, EASE_OUT } from '../../../shared/motion/tokens'
import { ProjectFormDialog } from '../components/ProjectDialogs'
import { findProjectMatch, projectQuery } from '../domain/projectSearch'
import { projectListScope, projectScrollContainer, recallProjectList, rememberProjectList, type ProjectListView } from '../projectListContext'
import { ProjectMatchExcerpt, ProjectMatchText } from '../components/ProjectMatchText'
import ProjectCardHero from '../components/ProjectCardHero'
import { useProjectsI18n } from '../projectsI18n'
import ActiveIndicator from '../../../shared/motion/ActiveIndicator'
import { PRESSED_BUTTON } from '../../../shared/motion/indicatorSelectors'
import '../projects.css'
import Doodle from '../../../shared/ui/Doodle'

const heroVariant = {
  hidden: { opacity: 0, y: -10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.46, ease: EASE_OUT } },
}

let hasAnimatedProjectsList = false
let projectsListCache: { owner: string; projects: ProjectItem[]; people: ProjectPerson[] } | null = null

type StatusFilter = 'all' | ProjectItem['status']

const VIEW_STORAGE_KEY = 'projects_view_mode_v1'
const readStoredView = (): ProjectListView => {
  if (typeof window === 'undefined') return 'detail'
  const raw = window.localStorage.getItem(VIEW_STORAGE_KEY)
  return raw === 'grid' || raw === 'list' || raw === 'detail' ? raw : 'detail'
}

const ProjectsPage = () => {
  const location = useLocation()
  return <ProjectList key={location.key} />
}

const ProjectList = () => {
  const navigate = useNavigate()
  const i18n = useProjectsI18n()
  const { reduceMotion } = useMotionPreference()
  const searchRef = useRef<HTMLInputElement>(null)
  const location = useLocation()
  const [origin] = useState(() => recallProjectList(location.key) ?? recallProjectList(location.state?.projectList))
  const pageRef = useRef<HTMLElement>(null)
  const [skipListEntrance, setSkipListEntrance] = useState(Boolean(origin))
  const [restoring, setRestoring] = useState(Boolean(origin))
  const [showFilters, setShowFilters] = useState(origin?.showFilters ?? false)
  const cache = projectsListCache?.owner === projectListScope() ? projectsListCache : null
  const [projects, setProjects] = useState<ProjectItem[]>(() => cache?.projects ?? [])
  const [people, setPeople] = useState<ProjectPerson[]>(() => cache?.people ?? [])
  const [loading, setLoading] = useState(() => !cache)
  const [search, setSearch] = useState(origin?.search ?? '')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(origin?.statusFilter ?? 'all')
  const [priorityFilter, setPriorityFilter] = useState<'all' | 'high' | 'medium' | 'low'>(origin?.priorityFilter ?? 'all')
  const [healthFilter, setHealthFilter] = useState<'all' | ProjectHealth>(origin?.healthFilter ?? 'all')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [viewMode, setViewMode] = useState<ProjectListView>(() => origin?.viewMode ?? readStoredView())

  useEffect(() => {
    if (typeof window === 'undefined') return
    window.localStorage.setItem(VIEW_STORAGE_KEY, viewMode)
  }, [viewMode])

  const load = async () => {
    const owner = projectListScope()
    const [nextProjects, nextPeople] = await Promise.all([projectsRepo.list(), db.projectPeople.toArray()])
    if (projectListScope() !== owner) return
    projectsListCache = { owner, projects: nextProjects, people: nextPeople }
    setProjects(nextProjects)
    setPeople(nextPeople)
    setLoading(false)
    setRestoring(false)
  }

  useEffect(() => { void load() }, [])
  useSyncDataRefresh(() => { void load() }, ['projectPeople'])

  const ownerMap = useMemo(() => new Map(people.map((p) => [p.id, p.name] as const)), [people])

  const clearSearch = () => {
    setSearch('')
    searchRef.current?.focus()
  }
  const resetFilters = () => {
    setStatusFilter('all')
    setPriorityFilter('all')
    setHealthFilter('all')
    clearSearch()
  }

  const membersByProject = useMemo(() => {
    const groups = new Map<string, ProjectPerson[]>()
    for (const person of people) {
      const group = groups.get(person.projectId) ?? []
      group.push(person)
      groups.set(person.projectId, group)
    }
    return groups
  }, [people])

  const query = useMemo(() => projectQuery(search), [search])
  const matching = useMemo(() => projects.flatMap(project => {
    if (priorityFilter !== 'all' && project.priority !== priorityFilter) return []
    if (healthFilter !== 'all' && project.health !== healthFilter) return []
    const members = membersByProject.get(project.id) ?? []
    const owner = project.ownerId ? ownerMap.get(project.ownerId) : undefined
    const hit = query && findProjectMatch(query, project, members, owner)
    return query && !hit ? [] : [{ project, members, owner, hit }]
  }), [healthFilter, priorityFilter, projects, query, membersByProject, ownerMap])
  const filtered = statusFilter === 'all' ? matching : matching.filter(({ project }) => project.status === statusFilter)

  const openProject = (projectId: string) => {
    rememberProjectList(location.key, {
      search, statusFilter, priorityFilter, healthFilter, showFilters, viewMode, projectId,
      ids: filtered.map(({ project }) => project.id),
      scrollTop: projectScrollContainer(pageRef.current)?.scrollTop ?? 0,
    })
    navigate(`/projects/${projectId}?list=${encodeURIComponent(location.key)}`)
  }

  const cards = () => Array.from(pageRef.current?.querySelectorAll<HTMLElement>('[data-project-id]') ?? [])
  // Wait for fresh data: an edit can reorder the list or remove the match.
  const restored = useRef(false)
  useLayoutEffect(() => {
    if (!origin || restoring || restored.current) return
    restored.current = true
    if (pageRef.current?.contains(document.activeElement)) return
    const target = cards().find(card => card.dataset.projectId === origin.projectId)
    const scroller = projectScrollContainer(pageRef.current)
    if (scroller) scroller.scrollTop = target ? origin.scrollTop : 0
    if (!target) {
      searchRef.current?.focus({ preventScroll: true })
      return
    }
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    target.dataset.returned = 'true'
    const clear = () => { delete target.dataset.returned }
    target.addEventListener('blur', clear, { once: true })
    return () => target.removeEventListener('blur', clear)
  }, [origin, restoring])

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: matching.length }
    for (const { project: p } of matching) c[p.status] = (c[p.status] ?? 0) + 1
    return c
  }, [matching])
  const statuses = useMemo(() => new Set(projects.map(p => p.status)), [projects])

  const [firstVisit] = useState(!hasAnimatedProjectsList)
  const shouldAnimateIn = !reduceMotion && firstVisit && !skipListEntrance

  useEffect(() => { hasAnimatedProjectsList = true }, [])

  const labelHealth = (health: ProjectHealth) =>
    health === 'on-track' ? i18n.health.onTrack
    : health === 'at-risk' ? i18n.health.atRisk
    : i18n.health.blocked

  const labelStatus = (status: ProjectItem['status']) => i18n.status[status] ?? status

  const STATUS_CHIPS: Array<{ key: StatusFilter; label: string; cls: string }> = [
    { key: 'all',      label: i18n.filter.all,      cls: '' },
    { key: 'planning', label: i18n.filter.planning,  cls: 'pj-chip--planning' },
    { key: 'active',   label: i18n.filter.active,    cls: 'pj-chip--active-status' },
    { key: 'blocked',  label: i18n.filter.blocked,   cls: 'pj-chip--blocked' },
    { key: 'done',     label: i18n.filter.done,      cls: 'pj-chip--done' },
    { key: 'archived', label: i18n.filter.archived,  cls: 'pj-chip--archived' },
  ]

  return (
    <section ref={pageRef} className="pj-page" data-reduce-motion={reduceMotion} data-resuming={skipListEntrance}>
      {/* ── Header ─────────────────────────────────────────────── */}
      <motion.div
        className="pj-header"
        variants={heroVariant}
        initial={shouldAnimateIn ? 'hidden' : false}
        animate="show"
      >
        <div className="type-heading-stack">
          <div className="pj-header__title-row">
            <h1 className="pj-title">{i18n.page.title}</h1>
          </div>
          <p className="pj-subtitle">{i18n.page.subtitle}</p>
        </div>
        <button
          type="button"
          className="pj-new-btn"
          onClick={() => setDialogOpen(true)}
        >
          <Plus size={15} strokeWidth={2.2} />
          {i18n.page.newProject}
        </button>
      </motion.div>

      {/* ── Controls ───────────────────────────────────────────── */}
      <motion.div
        className="pj-controls"
        initial={shouldAnimateIn ? { opacity: 0, y: 8 } : false}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: DURATION.slow, ease: EASE_OUT, delay: 0.12 }}
      >
        {/* Top: search + secondary filters */}
        <div className="pj-controls-top">
          <div className="pj-search-wrap">
            <Search size={15} strokeWidth={2} />
            <input
              ref={searchRef}
              className="pj-search-input"
              aria-label={i18n.page.searchPlaceholder}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat) return
                if (e.key === 'Escape' && search) {
                  e.stopPropagation()
                  clearSearch()
                } else if (e.key === 'Enter' && query && filtered.length === 1) {
                  e.preventDefault()
                  openProject(filtered[0].project.id)
                } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault()
                  cards().at(e.key === 'ArrowDown' ? 0 : -1)?.focus()
                }
              }}
              value={search}
              onChange={e => {
                setSkipListEntrance(true)
                setSearch(e.target.value)
              }}
              placeholder={i18n.page.searchPlaceholder}
            />
            {query && filtered.length === 1 ? (
              <button
                className="pj-search-summary pj-search-open"
                type="button"
                onClick={() => openProject(filtered[0].project.id)}
                aria-label={i18n.page.openMatch}
                aria-keyshortcuts="Enter"
              >
                <kbd aria-hidden="true">↵</kbd> {i18n.page.openMatch}
              </button>
            ) : query ? (
              <span className="pj-search-summary" role="status">{i18n.t(i18n.page.matches, { n: filtered.length })}</span>
            ) : null}
            {search && (
              <button type="button" className="pj-search-clear" aria-label={i18n.page.clearSearch} onClick={clearSearch}>
                <X size={15} />
              </button>
            )}
          </div>
          <div className="pj-secondary-filters" data-open={showFilters}>
            <button className="pj-filter-toggle" type="button" aria-expanded={showFilters} onClick={() => setShowFilters(v => !v)}>
              {i18n.page.filters} · {Number(priorityFilter !== 'all') + Number(healthFilter !== 'all')} ▾
            </button>
            <select
              className="pj-select"
              aria-label={i18n.filter.priorityLabel}
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as typeof priorityFilter)}
            >
              <option value="all">{i18n.filter.allPriorities}</option>
              <option value="high">{i18n.filter.high}</option>
              <option value="medium">{i18n.filter.medium}</option>
              <option value="low">{i18n.filter.low}</option>
            </select>
            <select
              className="pj-select"
              aria-label={i18n.filter.healthLabel}
              value={healthFilter}
              onChange={(e) => setHealthFilter(e.target.value as typeof healthFilter)}
            >
              <option value="all">{i18n.filter.allHealth}</option>
              <option value="on-track">{i18n.filter.onTrack}</option>
              <option value="at-risk">{i18n.filter.atRisk}</option>
              <option value="blocked">{i18n.filter.blocked}</option>
            </select>
            <div className="pj-view-toggle" role="group" aria-label={i18n.page.viewMode}>
              <ActiveIndicator selector={PRESSED_BUTTON} />
              <button
                type="button"
                className={`pj-view-toggle__btn${viewMode === 'detail' ? ' is-active' : ''}`}
                onClick={() => setViewMode('detail')}
                aria-label={i18n.page.detailView}
                title={i18n.page.detailView}
                aria-pressed={viewMode === 'detail'}
              >
                <StretchHorizontal size={14} strokeWidth={2} />
              </button>
              <button
                type="button"
                className={`pj-view-toggle__btn${viewMode === 'grid' ? ' is-active' : ''}`}
                onClick={() => setViewMode('grid')}
                aria-label={i18n.page.gridView}
                title={i18n.page.gridView}
                aria-pressed={viewMode === 'grid'}
              >
                <LayoutGrid size={14} strokeWidth={2} />
              </button>
              <button
                type="button"
                className={`pj-view-toggle__btn${viewMode === 'list' ? ' is-active' : ''}`}
                onClick={() => setViewMode('list')}
                aria-label={i18n.page.listView}
                title={i18n.page.listView}
                aria-pressed={viewMode === 'list'}
              >
                <Rows3 size={14} strokeWidth={2} />
              </button>
            </div>
          </div>
        </div>

        {/* Status filter chips */}
        <div className="pj-chips" role="group" aria-label={i18n.filter.statusLabel}>
          {STATUS_CHIPS.map((chip) => {
            const n = counts[chip.key] ?? 0
            if (chip.key !== 'all' && chip.key !== statusFilter && !statuses.has(chip.key)) return null
            return (
              <button
                key={chip.key}
                type="button"
                className={`pj-chip ${chip.cls}${statusFilter === chip.key ? ' pj-chip--active' : ''}`}
                aria-pressed={statusFilter === chip.key}
                onClick={() => setStatusFilter(chip.key)}
              >
                {chip.label}
                <span className="pj-chip__count">{n}</span>
              </button>
            )
          })}
        </div>
      </motion.div>

      {/* ── Loading ─────────────────────────────────────────────── */}
      {loading ? (
        <div className="pj-empty">
          <p style={{ color: 'color-mix(in srgb, var(--text-primary) 40%, transparent)', fontSize: 'var(--fs-ui)' }}>{i18n.page.loading}</p>
        </div>
      ) : null}

      {/* ── Empty state ─────────────────────────────────────────── */}
      {!loading && projects.length === 0 ? (
        <motion.div
          className="pj-empty"
          initial={reduceMotion ? false : { opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: DURATION.medium, ease: EASE_OUT }}
        >
          <Doodle name="laying" className="pj-empty__art" />
          <h2>{i18n.page.emptyTitle}</h2>
          <p>{i18n.page.emptyDesc}</p>
          <button
            type="button"
            className="pj-new-btn pj-new-btn--secondary"
            onClick={() => setDialogOpen(true)}
          >
            <Plus size={15} />
            {i18n.page.createFirst}
          </button>
        </motion.div>
      ) : !loading && filtered.length === 0 ? (
        <div className="pj-empty pj-empty--filtered">
          <h2 aria-live="polite">{i18n.page.noResults}</h2>
          <button type="button" className="pj-new-btn pj-new-btn--secondary" onClick={resetFilters}>
            <RotateCcw size={15} />
            {i18n.page.resetFilters}
          </button>
        </div>
      ) : null}

      {/* ── Card list ───────────────────────────────────────────── */}
      <div
        className={`pj-card-list pj-card-list--${viewMode}`}
        onKeyDown={event => {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return
          if (event.key === 'Escape') {
            event.stopPropagation()
            searchRef.current?.focus()
            return
          }
          const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown'
          if (!vertical && !(viewMode === 'grid' && ['ArrowLeft', 'ArrowRight'].includes(event.key))) return
          event.preventDefault()
          const list = cards()
          const index = list.indexOf(event.target as HTMLElement)
          const columns = viewMode === 'grid' && vertical
            ? getComputedStyle(event.currentTarget).gridTemplateColumns.split(' ').length
            : 1
          const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -columns : columns
          if (index + step < 0 && event.key === 'ArrowUp') searchRef.current?.focus()
          else list[index + step]?.focus()
        }}
      >
        {viewMode === 'list' && filtered.length > 0 && <div className="pj-row pj-row--legend" aria-hidden>
          <span /><span>{i18n.page.title}</span><span>{i18n.dialog.pillPriority}</span><span>{i18n.dialog.pillStatus}</span>
          <span>{i18n.dialog.pillOwner}</span><span>{i18n.page.cardTimeline}</span><span>{i18n.page.progressCaption}</span><span />
        </div>}
        {filtered.map(({ project, members, owner, hit }, index) => {
          const ownerName = owner ?? i18n.page.cardUnassigned
          const title = hit?.field === 'fieldTitle' ? <ProjectMatchText hit={hit} /> : project.title
          const excerpt = hit && hit.field !== 'fieldTitle'
            ? <ProjectMatchExcerpt hit={hit} label={i18n.dialog[hit.field]} />
            : null
          const timeline = !project.startDate && !project.dueDate ? i18n.page.unscheduled : `${project.startDate ?? i18n.page.cardTBD} – ${project.dueDate ?? i18n.page.cardTBD}`
          const healthSlug = project.health === 'on-track' ? 'track' : project.health === 'at-risk' ? 'risk' : 'blocked'
          const projectColor = resolveProjectColor(project)
          const goNav = () => openProject(project.id)
          const onKey = (e: React.KeyboardEvent) => {
            if (!e.repeat && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); goNav() }
          }

          if (viewMode === 'list') {
            return (
              <div
                key={project.id}
                className={`pj-row pj-row--${healthSlug}`}
                style={{ '--pj-i': Math.min(index, 6) } as CSSProperties}
                data-project-id={project.id}
                onClick={goNav}
                role="button"
                tabIndex={0}
                onKeyDown={onKey}
              >
                <span className={`pj-row__health-dot pj-row__health-dot--${healthSlug}`} aria-label={labelHealth(project.health)} />
                <div className="pj-row__heading">
                  <h3 className="pj-row__title" title={project.title} aria-label={project.title}>{title}</h3>
                  {excerpt}
                </div>
                <span className={project.priority ? `pj-row__pri pj-row__pri--${project.priority}` : 'pj-row__pri'}>
                  {project.priority ? i18n.filter[project.priority] : '—'}
                </span>
                <span className={`pj-row__status pj-row__status--${project.status}`}>{labelStatus(project.status)}</span>
                <span className="pj-row__owner" title={ownerName}>{ownerName}</span>
                <span className="pj-row__timeline" title={timeline}>{timeline}</span>
                <div className="pj-row__progress">
                  <div className="pj-progress pj-progress--thin">
                    <span className="pj-progress__fill" style={{ width: `${project.progress}%` }} />
                  </div>
                  <span className="pj-row__pct">{project.progress}%</span>
                </div>
                <ArrowRight size={13} className="pj-row__arrow" />
              </div>
            )
          }

          if (viewMode === 'grid') {
            return (
              <div
                key={project.id}
                className="pj-tile"
                style={{ '--pj-i': Math.min(index, 6) } as CSSProperties}
                data-project-id={project.id}
                onClick={goNav}
                role="button"
                tabIndex={0}
                onKeyDown={onKey}
              >
                <h3 className="pj-tile__title" title={project.title} aria-label={project.title}>{title}</h3>
                <div className="pj-tile__topbar">
                  <span className="pj-project-dot" style={{ background: projectColor }} aria-hidden />
                  <span className={`pj-badge pj-badge--${healthSlug}`}>{labelHealth(project.health)}</span>
                  <span className="pj-tile__pct">{project.progress}%</span>
                </div>
                {excerpt ?? ((project.goal || project.description) ? (
                  <p className="pj-tile__goal">{project.goal || project.description}</p>
                ) : null)}
                <div className="pj-progress pj-progress--thin">
                  <span className="pj-progress__fill" style={{ width: `${project.progress}%` }} />
                </div>
                <div className="pj-tile__footer">
                  <span className={`pj-badge-status pj-badge-status--${project.status}`}>{labelStatus(project.status)}</span>
                  <span className="pj-tile__owner">{ownerName}</span>
                </div>
              </div>
            )
          }

          // detail (default — hero card)
          return (
            <ProjectCardHero
              key={project.id}
              project={project}
              members={members}
              title={title}
              excerpt={hit?.field === 'fieldNextAction' ? null : excerpt}
              nextAction={hit?.field === 'fieldNextAction' ? <ProjectMatchText hit={hit} /> : project.nextAction}
              ownerName={ownerName}
              overdueCount={0}
              nextActionLabel={i18n.page.cardNextAction}
              ownerLabel={i18n.page.cardOwner}
              timelineLabel={i18n.page.cardTimeline}
              timelineValue={timeline}
              openLabel={i18n.page.cardOpenWorkspace}
              overdueLabel={i18n.page.cardOverdue ?? ''}
              onOpen={goNav}
              reduceMotion={reduceMotion}
              shouldAnimateIn={shouldAnimateIn}
            />
          )
        })}
      </div>

      {/* ── Dialogs ─────────────────────────────────────────────── */}
      <ProjectFormDialog
        open={dialogOpen}
        people={people}
        onClose={() => setDialogOpen(false)}
        onSubmit={async payload => {
          await projectsRepo.create(payload)
          void load()
        }}
      />
    </section>
  )
}

export default ProjectsPage
