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
  closed?: boolean
  updatedAt: number
}

export type SearchHit = SearchDoc & { snippet?: string }

const SNIPPET_BEFORE = 14
const SNIPPET_AFTER = 46

const snippetAround = (text: string, needle: string) => {
  const plain = markdownToPreview(text)
  const index = plain.toLowerCase().indexOf(needle)
  if (index < 0) return undefined
  const start = Math.max(0, index - SNIPPET_BEFORE)
  const end = Math.min(plain.length, index + needle.length + SNIPPET_AFTER)
  return `${start > 0 ? '…' : ''}${plain.slice(start, end)}${end < plain.length ? '…' : ''}`
}

/**
 * Case-insensitive substring search. Title matches outrank body matches (a title that
 * starts with the query ranks highest), open items outrank closed ones, then the most
 * recently updated first. At most `perKind` hits per kind.
 */
export const searchDocs = (docs: SearchDoc[], query: string, perKind = 5): SearchHit[] => {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const scored: Array<{ doc: SearchDoc; score: number; bodyMatch: boolean }> = []
  for (const doc of docs) {
    const title = doc.title.toLowerCase()
    const score = title.startsWith(needle) ? 3 : title.includes(needle) ? 2 : doc.body.toLowerCase().includes(needle) ? 1 : 0
    if (score) scored.push({ doc, score: score - (doc.closed ? 1.5 : 0), bodyMatch: score === 1 })
  }
  scored.sort((a, b) => b.score - a.score || b.doc.updatedAt - a.doc.updatedAt)
  const perKindCount = new Map<SearchKind, number>()
  const hits: SearchHit[] = []
  for (const { doc, bodyMatch } of scored) {
    const count = perKindCount.get(doc.kind) ?? 0
    if (count >= perKind) continue
    // Skip Markdown rendering beyond the visible quota. A URL-only match
    // must not consume a slot that could display a visible match.
    const snippet = bodyMatch ? snippetAround(doc.body, needle) : undefined
    if (bodyMatch && !snippet) continue
    perKindCount.set(doc.kind, count + 1)
    hits.push({ ...doc, snippet })
  }
  return hits
}
