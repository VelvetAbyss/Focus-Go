import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { Node } from '@tiptap/pm/model'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export function literalMatches(text: string, query: string) {
  if (!query) return []
  const expression = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  return Array.from(text.matchAll(expression), (match) => ({
    from: match.index,
    to: match.index + match[0].length,
  }))
}

export function hitExcerpt(text: string, query: string, fallback: string) {
  if (!query) return fallback
  const hit = text.toLowerCase().indexOf(query.toLowerCase())
  if (hit < 0) return fallback
  const start = Math.max(0, hit - 16)
  const end = hit + query.length + 54
  return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
}

type Match = { from: number; to: number }
export function findInDoc(doc: Node, query: string) {
  const hits: Match[] = []
  if (query)
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return true
      // Preserve positions across adjacent text nodes with different formatting.
      const text = node.textBetween(0, node.content.size, '', '\ufffc')
      for (const match of literalMatches(text, query)) {
        hits.push({ from: pos + 1 + match.from, to: pos + 1 + match.to })
      }
      return false
    })
  return hits
}

type HitState = { query: string; index: number; hits: Match[]; marks: DecorationSet }
export const noteFindKey = new PluginKey<HitState>('focusgo-note-find')

export const NoteFind = Extension.create({
  name: 'noteFind',
  addProseMirrorPlugins() {
    return [
      new Plugin<HitState>({
        key: noteFindKey,
        state: {
          init: () => ({ query: '', index: 0, hits: [], marks: DecorationSet.empty }),
          apply(tr, prev) {
            const action = tr.getMeta(noteFindKey) as { query?: string; delta?: number } | undefined
            if (!action && (!tr.docChanged || !prev.query)) return prev
            const query = action?.query ?? prev.query
            const hits = tr.docChanged || query !== prev.query ? findInDoc(tr.doc, query) : prev.hits
            let index = 0
            if (hits.length && query === prev.query) {
              const previous = prev.hits[prev.index]
              if (tr.docChanged && previous) {
                // Follow the text rather than the ordinal when earlier hits
                // are added or removed. If deleted, take the next or last hit.
                const anchor = tr.mapping.mapResult(previous.from, 1)
                // A full snapshot replaces both sides of the position. Its
                // mapped endpoint no longer identifies the original text.
                if (anchor.deletedAcross) {
                  index = Math.min(prev.index, hits.length - 1)
                } else {
                  const mapped = hits.findIndex(hit => hit.to > anchor.pos)
                  index = mapped < 0 ? hits.length - 1 : mapped
                }
              } else {
                index = (prev.index + (action?.delta ?? 0) + hits.length) % hits.length
              }
            }
            const marks = DecorationSet.create(
              tr.doc,
              hits.map(({ from, to }, i) =>
                Decoration.inline(from, to, {
                  class: i === index ? 'note-hit is-current' : 'note-hit',
                }),
              ),
            )
            return { query, index, hits, marks }
          },
        },
        props: {
          decorations(state) {
            return noteFindKey.getState(state)?.marks
          },
        },
      }),
    ]
  },
})
