import { buildNoteDetailRoute, buildTaskDetailRoute } from '../../app/routes/routes'

const MAX_RETURN_LENGTH = 2048

const readSafeReturnUrl = (search: string): URL | null => {
  const candidate = new URLSearchParams(search).get('from')
  if (!candidate || candidate.length > MAX_RETURN_LENGTH || !candidate.startsWith('/') || candidate.startsWith('//') || /[\\\r\n#]/.test(candidate)) return null
  try {
    const url = new URL(candidate, 'https://focusgo.local')
    if (url.origin !== 'https://focusgo.local') return null
    return url
  } catch {
    return null
  }
}

/** Only routes that can restore their selected object are valid return targets. */
export const readReturnPath = (search: string): string | null => {
  const url = readSafeReturnUrl(search)
  if (!url || (url.pathname !== '/tasks' && !/^\/projects\/[^/]+$/.test(url.pathname) && !(url.pathname === '/crm' && url.searchParams.get('customer')))) return null
  return `${url.pathname}${url.search}`
}

export const readNoteReturnPath = (search: string): string | null => {
  const url = readSafeReturnUrl(search)
  if (!url || url.pathname !== '/note' || !url.searchParams.get('note')) return null
  return `${url.pathname}${url.search}`
}

export const withReturnPath = (target: string, from: string): string => {
  const separator = target.includes('?') ? '&' : '?'
  return `${target}${separator}from=${encodeURIComponent(from)}`
}

export const buildNoteRouteWithReturn = (noteId: string, from: string): string =>
  withReturnPath(buildNoteDetailRoute(noteId), from)

// Nested return paths grow as each level is URL-encoded. When the whole
// chain no longer fits, keep a valid link to the nearest object.
export const buildTaskRouteFromNote = (taskId: string, noteId: string, from: string | null): string => {
  const note = buildNoteDetailRoute(noteId)
  const source = from ? withReturnPath(note, from) : note
  return withReturnPath(buildTaskDetailRoute(taskId), source.length <= MAX_RETURN_LENGTH ? source : note)
}

export const withTaskContext = (from: string, taskId: string): string => {
  const url = new URL(from, 'https://focusgo.local')
  if (url.pathname !== '/tasks' && !/^\/projects\/[^/]+$/.test(url.pathname)) return buildTaskDetailRoute(taskId)
  url.searchParams.set('task', taskId)
  if (url.pathname.length + url.search.length > MAX_RETURN_LENGTH) url.searchParams.delete('from')
  const path = `${url.pathname}${url.search}`
  return path.length <= MAX_RETURN_LENGTH ? path : buildTaskDetailRoute(taskId)
}

export const readCrmReturnPath = (search: string): string | null => {
  const path = readReturnPath(search)
  return path?.startsWith('/crm?') ? path : null
}
