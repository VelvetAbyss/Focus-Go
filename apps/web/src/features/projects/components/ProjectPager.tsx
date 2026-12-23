import { useLayoutEffect, useRef } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { ProjectItem } from '../../../data/models/types'
import { currentProjectTab } from '../projectListContext'
import { useProjectsI18n } from '../projectsI18n'

type Props = {
  listKey: string
  ids: string[]
  projectId: string
  projects: ProjectItem[]
}

// Keep the order the reader saw, even when editing moves a project to the top.
export default function ProjectPager({ listKey, ids, projectId, projects }: Props) {
  const { page, t } = useProjectsI18n()
  const location = useLocation()
  const navigate = useNavigate()
  const nav = useRef<HTMLElement>(null)
  const names = new Map(projects.map(p => [p.id, p.title]))
  const order = names.size ? ids.filter(id => id === projectId || names.has(id)) : ids
  const index = order.indexOf(projectId)
  const previous = order[index - 1]
  const next = order[index + 1]

  useLayoutEffect(() => {
    const direction = location.state?.projectStep
    if (direction !== 1 && direction !== -1) return
    const available = nav.current?.querySelectorAll<HTMLButtonElement>('button:enabled')
    const button = direction === 1 ? available?.[available.length - 1] : available?.[0]
    button?.focus({ preventScroll: true })
  }, [location.state])

  if (index < 0 || order.length < 2) return null
  const step = (direction: -1 | 1) => {
    const id = order[index + direction]
    if (!id) return
    const params = new URLSearchParams({ list: listKey })
    const tab = currentProjectTab()
    if (tab !== 'overview') params.set('tab', tab)
    navigate(`/projects/${id}?${params}`, { replace: true, state: { projectStep: direction } })
  }

  return (
    <nav
      ref={nav}
      className="pd-project-pager"
      aria-label={page.browseProjects}
      onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if (event.repeat && ['Enter', ' ', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
          event.preventDefault()
          return
        }
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        step(event.key === 'ArrowLeft' ? -1 : 1)
      }}
    >
      <button type="button" aria-label={page.previousProject} title={names.get(previous) ?? page.previousProject}
        disabled={!previous} onClick={() => step(-1)}>
        <ChevronLeft size={16} />
      </button>
      <span className="pd-project-pager__count" aria-live="polite" aria-atomic="true">
        <span className="sr-only">{t(page.projectPosition, { n: index + 1, total: order.length })}</span>
        <span aria-hidden="true"><strong>{index + 1}</strong> / {order.length}</span>
      </span>
      <button type="button" aria-label={page.nextProject} title={names.get(next) ?? page.nextProject}
        disabled={!next} onClick={() => step(1)}>
        <ChevronRight size={16} />
      </button>
    </nav>
  )
}
