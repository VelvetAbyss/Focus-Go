import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, Folder, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '../../../shared/ui/popover'
import { cn } from '@/lib/utils'
import type { ProjectItem } from '../../../data/models/types'
import { useI18n } from '../../../shared/i18n/useI18n'

type TaskProjectAssignCardProps = {
  projectId?: string
  projects: ProjectItem[]
  onChange: (nextProjectId?: string) => void
}

const TaskProjectAssignCard = ({ projectId, projects, onChange }: TaskProjectAssignCardProps) => {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const labelId = useId()

  const activeProjects = useMemo(
    () => projects.filter((project) => project.status !== 'archived'),
    [projects],
  )
  const currentProject = projectId ? projects.find((project) => project.id === projectId) : undefined
  const isOrphan = Boolean(projectId && (!currentProject || currentProject.status === 'archived'))

  const select = (nextId?: string) => {
    onChange(nextId)
    setOpen(false)
    triggerRef.current?.focus()
  }

  const showSearch = activeProjects.length > 6

  const projectLabel = currentProject
    ? `${currentProject.title}${isOrphan ? ` ${t('tasks.drawer.projectArchivedSuffix')}` : ''}`
    : t(projectId ? 'tasks.drawer.projectMissing' : 'tasks.drawer.projectUnassigned')

  return (
    <section className="task-detail-card task-detail-project tdv2-section-enter">
      <div className="task-detail-property-heading">
        <p id={labelId} className="task-detail-kicker">{t('tasks.drawer.project')}</p>
        {projectId ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('tasks.drawer.removeProject')}
            className="task-detail-project__remove"
            onClick={() => select(undefined)}
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        ) : null}
      </div>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            ref={triggerRef}
            className="task-detail-project__trigger"
            aria-labelledby={`${labelId} ${labelId}-value`}
            title={projectLabel}
          >
            <Folder className="h-4 w-4 shrink-0 text-ink-3" aria-hidden="true" />
            <span
              id={`${labelId}-value`}
              className={cn('task-detail-project__value', (!projectId || isOrphan) && 'text-ink-3')}
            >
              {projectLabel}
            </span>
            <ChevronDown className="task-detail-project__chevron h-4 w-4 shrink-0 text-ink-3" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={8}
          collisionPadding={8}
          aria-labelledby={labelId}
          className={cn(
            'flex max-h-[calc(var(--radix-popover-content-available-height)/var(--overlay-scale,1))] w-[320px] max-w-[calc(100vw-32px)] flex-col overflow-y-auto overscroll-contain rounded-[var(--radius-md)] border border-rule p-2 shadow-[var(--shadow-card-lg)] motion-reduce:!animate-none',
            // Keep the search field still when filtering a list above the trigger.
            showSearch && 'h-[360px]',
          )}
        >
          <ProjectPickerList
            projects={activeProjects}
            showSearch={showSearch}
            currentProjectId={projectId}
            onSelect={select}
          />
        </PopoverContent>
      </Popover>
    </section>
  )
}

const ROW_CLASS = 'flex w-full items-start gap-2 rounded-[var(--radius-md)] px-2 py-2 text-left text-ui transition-colors hover:bg-[color:var(--surface-hover)] aria-pressed:bg-[color:var(--surface-hover)] aria-pressed:font-semibold motion-reduce:transition-none'

type ProjectPickerListProps = {
  projects: ProjectItem[]
  showSearch: boolean
  currentProjectId?: string
  onSelect: (nextId?: string) => void
}

const ProjectPickerList = ({
  projects,
  showSearch,
  currentProjectId,
  onSelect,
}: ProjectPickerListProps) => {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const search = showSearch ? query.trim().toLowerCase() : ''
  const filtered = search ? projects.filter((project) => project.title.toLowerCase().includes(search)) : projects

  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return
    const input = event.target instanceof HTMLInputElement
    if (input && event.key === 'Enter' && search && filtered.length === 1) {
      event.preventDefault()
      onSelect(filtered[0].id)
      return
    }
    if (input && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, button'))
    const index = controls.indexOf(event.target as HTMLElement)
    if (index === -1) return
    event.preventDefault()
    const count = controls.length
    switch (event.key) {
      case 'Home': controls[0].focus(); break
      case 'End': controls[count - 1].focus(); break
      case 'ArrowDown': controls[(index + 1) % count].focus(); break
      case 'ArrowUp': controls[(index + count - 1) % count].focus(); break
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5" onKeyDown={navigate}>
      {showSearch ? (
        <div className="relative shrink-0">
          <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[color:var(--text-secondary)]" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={t('tasks.drawer.searchProject')}
            placeholder={t('tasks.drawer.searchProject')}
            className="h-8 rounded-[var(--radius-md)] border-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] bg-[color:var(--bg-muted)] pl-7 text-label"
            autoFocus
          />
        </div>
      ) : null}
      <div className="min-h-12 space-y-0.5 overflow-y-auto overscroll-contain p-1.5">
        {!search ? (
          <button
            type="button"
            aria-pressed={!currentProjectId}
            onClick={() => onSelect(undefined)}
            className={ROW_CLASS}
          >
            <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-3" />
            <span className="flex-1">{t('tasks.drawer.projectUnassigned')}</span>
            {!currentProjectId ? <Check className="mt-0.5 h-3.5 w-3.5 text-ink-3" /> : null}
          </button>
        ) : null}
        {filtered.length === 0 ? (
          <p role="status" className="px-3 py-4 text-center text-label text-[color:var(--text-secondary)]">
            {t(search ? 'tasks.drawer.noMatchingProjects' : 'emptyState.projects.title')}
          </p>
        ) : (
          filtered.map((project) => (
            <button
              key={project.id}
              type="button"
              aria-pressed={currentProjectId === project.id}
              onClick={() => onSelect(project.id)}
              className={ROW_CLASS}
            >
              <Folder className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-3" />
              <span className="min-w-0 flex-1 whitespace-normal [overflow-wrap:anywhere]">{project.title}</span>
              {currentProjectId === project.id ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-3" /> : null}
            </button>
          ))
        )}
      </div>
    </div>
  )
}

export default TaskProjectAssignCard
