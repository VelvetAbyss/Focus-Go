import type { TaskItem } from '../../data/models/types'
import { markdownToPreview } from '../utils/markdownPreview'

/** Everything ⌘K can find, flattened to title + searchable body. */
export type SearchKind = 'task' | 'note' | 'diary' | 'project' | 'customer'

export type SearchDoc = {
  kind: SearchKind
  id: string
  title: string
  /** Plain or markdown text searched after the title. */
  body: string
  /** Shown under the title when the match is in the title (a date, a status). */
  meta?: string
  /** Finished items (done tasks, archived projects) rank below open ones. */
  task?: TaskItem
  closed?: boolean
  updatedAt: number
}

export type SearchHit = SearchDoc & { snippet?: string }

const SNIPPET_BEFORE = 14
const SNIPPET_AFTER = 46

const snippetAround = (text: string, [needle, ...rest]: string[]) => {
  const plain = markdownToPreview(text)
  const lower = plain.toLowerCase()
  if (!rest.every(term => lower.includes(term))) return undefined
  const index = lower.indexOf(needle)
  if (index < 0) return undefined
  const start = Math.max(0, index - SNIPPET_BEFORE)
  const end = Math.min(plain.length, index + needle.length + SNIPPET_AFTER)
  return `${start > 0 ? '…' : ''}${plain.slice(start, end)}${end < plain.length ? '…' : ''}`
}

/**
 * Prefer the full phrase in the title, then all words in the title, then
 * mixed title/body and body-only hits. Keep the existing closed-item penalty
 * and recency tie-break. Search only visible body text for the final match.
 */
export function taskQuery(query: string, now = new Date()) {
  let open = false, waiting = false, previousWeek = false
  const text = query.replace(/\blast week\b/gi, '上周').split(/\s+/).filter(word => {
    if (word === '等待' || word === 'waiting') waiting = true
    else if (word === '未完成' || word === 'open') open = true
    else if (word === '上周') previousWeek = true
    else return true
    return false
  }).join(' ')
  const monday = new Date(now.getFullYear(),now.getMonth(),now.getDate()-(now.getDay()+6)%7)
  const previous = new Date(monday)
  previous.setDate(previous.getDate()-7)
  return {text, filtered: open||waiting||previousWeek, accepts(task: TaskItem) {
    if (waiting && task.status!=='waiting') return false
    if (open && (task.status==='done'||task.status==='dropped')) return false
    if (!previousWeek) return true
    const date = task.dueDate || task.endDate || task.startDate
    if (!date) return false
    const at = new Date(date+'T00:00:00')
    return at >= previous && at < monday
  }}
}

export const searchDocs = (docs: SearchDoc[], query: string, perKind = 5): SearchHit[] => {
  const raw = query.trim().toLowerCase()
  if (!raw) return []
  const filter = taskQuery(raw)
  const words = (text: string) => [...new Set(text.split(/\s+/))]
  const taskTerms = words(filter.text)
  const rawTerms = words(raw)
  const scored: Array<{ doc: SearchDoc; score: number; bodyTerms?: string[] }> = []
  for (const doc of docs) {
    if (filter.filtered && doc.task && !filter.accepts(doc.task)) continue
    const needle = doc.task ? filter.text : raw
    const terms = doc.task ? taskTerms : rawTerms
    const title = doc.title.toLowerCase()
    let score = title.startsWith(needle) ? 3 : title.includes(needle) ? 2 : 0
    let bodyTerms: string[] | undefined
    if (!score) {
      const body = doc.body.toLowerCase()
      if (body.includes(needle)) {
        score = 1
        bodyTerms = [needle]
      } else {
        if (terms.length < 2) continue
        bodyTerms = terms.filter(term => !title.includes(term))
        if (!bodyTerms.every(term => body.includes(term))) continue
        score = bodyTerms.length === 0 ? 1.75 : bodyTerms.length < terms.length ? 1.25 : 0.75
      }
    }
    scored.push({ doc, score: score - (doc.closed ? 1.5 : 0), bodyTerms })
  }
  scored.sort((a, b) => b.score - a.score || b.doc.updatedAt - a.doc.updatedAt)
  const perKindCount = new Map<SearchKind, number>()
  const hits: SearchHit[] = []
  for (const { doc, bodyTerms } of scored) {
    const count = perKindCount.get(doc.kind) ?? 0
    if (count >= perKind) continue
    // Skip Markdown rendering beyond the visible quota. A URL-only match
    // must not consume a slot that could display a visible match.
    const snippet = bodyTerms?.length ? snippetAround(doc.body, bodyTerms) : undefined
    if (bodyTerms?.length && !snippet) continue
    perKindCount.set(doc.kind, count + 1)
    hits.push({ ...doc, snippet })
  }
  return hits
}
