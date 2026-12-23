import type { ProjectHealth, ProjectItem } from '../../data/models/types'
import { getAuth } from '../../store/auth'

export type ProjectListView = 'detail' | 'grid' | 'list'

export type ProjectListContext = {
  search: string
  statusFilter: 'all' | ProjectItem['status']
  priorityFilter: 'all' | NonNullable<ProjectItem['priority']>
  healthFilter: 'all' | ProjectHealth
  viewMode: ProjectListView
  showFilters: boolean
  scrollTop: number
  projectId: string
  ids: string[]
}

// The router entry key travels with nested return paths. Queries, names and
// project sets stay in this tab's memory and never go into a URL or storage.
export const projectListScope = (): string => getAuth()?.user?.id ?? 'guest'
const history = new Map<string, { owner: string; list: ProjectListContext }>()

export function rememberProjectList(key: string, list: ProjectListContext) {
  history.delete(key)
  history.set(key, { owner: projectListScope(), list })
  if (history.size > 12) history.delete(history.keys().next().value!)
}

export function recallProjectList(key: unknown) {
  if (typeof key !== 'string') return
  const saved = history.get(key)
  if (saved?.owner === projectListScope()) return saved.list
}

export function projectScrollContainer(node: HTMLElement | null): HTMLElement | null {
  while (node) {
    const overflow = window.getComputedStyle(node).overflowY
    if (node.scrollHeight > node.clientHeight + 1 && (overflow === 'auto' || overflow === 'scroll')) return node
    if (node.classList.contains('focus-shell__route-layer')) break
    node = node.parentElement
  }
  return null
}

// Rapid key presses can update browser history before React commits the tab.
export const currentProjectTab = () => new URLSearchParams(window.location.search).get('tab') || 'overview'
