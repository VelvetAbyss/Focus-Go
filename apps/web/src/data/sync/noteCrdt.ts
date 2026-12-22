import * as Y from 'yjs'
import type { NoteUpdateInput } from '@focus-go/core'
import type { NoteItem } from '../models/types'
import { getNoteListText } from '../../features/notes/model/noteListText'
import { getSchema, type JSONContent } from '@tiptap/core'
import { prosemirrorJSONToYXmlFragment, yDocToProsemirrorJSON } from '@tiptap/y-tiptap'
import { createRichTextExtensions } from '../../features/notes/model/richTextExtensions'
import { ensureRichDoc, richDocToMarkdown } from '../../features/notes/model/richTextCodec'

export const NOTE_CRDT_ORIGIN = 'focusgo-remote-note'
const field = 'default'
let noteSchema: ReturnType<typeof getSchema> | undefined
const getNoteSchema = () => noteSchema ??= getSchema(createRichTextExtensions())
const canonicalBody = (value: unknown) => getNoteSchema().nodeFromJSON(value).toJSON()
const toBytes = (state: string) => Uint8Array.from(atob(state), char => char.charCodeAt(0))
export const encodeNoteCrdt = (doc: Y.Doc) => {
  let binary = ''
  for (const byte of Y.encodeStateAsUpdate(doc)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export const applyNoteCrdt = (doc: Y.Doc, state: string) => {
  if (state.length > 16 * 1024 * 1024) throw new Error('Note CRDT state exceeds limit')
  Y.applyUpdate(doc, toBytes(state), NOTE_CRDT_ORIGIN)
}

export const hasSameNoteCrdtEpoch = (doc: Y.Doc, state: string) => {
  const remote = new Y.Doc()
  try {
    applyNoteCrdt(remote, state)
    const epoch = doc.getMap('focusgo').get('epoch')
    return Boolean(epoch) && epoch === remote.getMap('focusgo').get('epoch')
  } finally { remote.destroy() }
}

export const containsNoteCrdtState = (targetState: string, sourceState: string) => {
  if (!targetState || !sourceState) return false
  let doc: Y.Doc | null = null
  try {
    doc = createNoteCrdt({ type: 'doc', content: [] }, targetState)
    if (!hasSameNoteCrdtEpoch(doc, sourceState)) return false
    const before = encodeNoteCrdt(doc)
    applyNoteCrdt(doc, sourceState)
    return before === encodeNoteCrdt(doc)
  } catch { return false } finally { doc?.destroy() }
}

export const createNoteCrdt = (content: JSONContent, state?: string | null) => {
  const doc = new Y.Doc()
  if (state) {
    try { applyNoteCrdt(doc, state); return doc } catch (error) { doc.destroy(); throw error }
  }
  // Two upgraded clients opening the same legacy snapshot must share exactly
  // the same initial structs, rather than inserting its paragraphs twice.
  const seed = new Y.Doc()
  const canonical = canonicalBody(content)
  const serialized = JSON.stringify(canonical)
  let hash = 2166136261
  for (let i = 0; i < serialized.length; i++) hash = Math.imul(hash ^ serialized.charCodeAt(i), 16777619)
  seed.clientID = hash >>> 0
  seed.getMap('focusgo').set('epoch', `${hash >>> 0}:${serialized.length}`)
  prosemirrorJSONToYXmlFragment(getNoteSchema(), canonical, seed.getXmlFragment(field))
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(seed), NOTE_CRDT_ORIGIN)
  seed.destroy()
  return doc
}

export const noteCrdtProjection = (doc: Y.Doc) => {
  const contentJson = canonicalBody(yDocToProsemirrorJSON(doc, field)) as JSONContent
  return { contentJson: contentJson as Record<string, unknown>, contentMd: richDocToMarkdown(contentJson), crdtState: encodeNoteCrdt(doc) }
}

const stable = (value: unknown): string => value && typeof value === 'object'
  ? Array.isArray(value) ? `[${value.map(stable).join(',')}]` : JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, stable(item)])))
  : JSON.stringify(value)

const verifiedDoc = (value: Record<string, unknown>) => {
  if (typeof value.crdtState !== 'string') return null
  const doc = createNoteCrdt({ type: 'doc', content: [] }, value.crdtState)
  const projected = yDocToProsemirrorJSON(doc, field)
  const body = ensureRichDoc(value.contentJson as Record<string, unknown> | null, String(value.contentMd ?? ''))
  if (stable(canonicalBody(projected)) !== stable(canonicalBody(body))) { doc.destroy(); return null }
  return doc
}

export const isNoteCrdtSnapshot = (value: { contentJson?: Record<string, unknown> | null; contentMd: string; crdtState?: string }) => {
  try {
    const doc = verifiedDoc(value)
    if (!doc) return false
    doc.destroy()
    return true
  } catch { return false }
}

type Snapshot = Record<string, unknown>

// Inspect the operations, not the bounding box of a text diff. Adding a
// prefix and a suffix around a word does not replace the word between them.
const replacement = (base: string, branch: string) => {
  const doc = createNoteCrdt({ type: 'doc', content: [] }, base)
  let range: string | null = null
  try {
    doc.getXmlFragment(field).observeDeep(events => {
      if (events.length !== 1 || !(events[0] instanceof Y.YTextEvent)) return
      const event = events[0]
      const delta = event.delta
      const offset = delta[0]?.retain ?? 0
      const edits = offset ? delta.slice(1) : delta
      if (edits.length !== 2 || delta.some(part => part.attributes)) return
      const removed = edits.find(part => part.delete)?.delete
      const added = edits.find(part => part.insert)?.insert
      if (removed && typeof added === 'string') range = JSON.stringify([event.path, offset, removed])
    })
    applyNoteCrdt(doc, branch)
    return range
  } finally { doc.destroy() }
}

const sameReplacementRange = (base: Snapshot, local: Snapshot, remote: Snapshot) => {
  if (!base.id || base.id !== local.id || base.id !== remote.id || base._deleted || base.deletedAt
    || typeof base.crdtState !== 'string' || typeof local.crdtState !== 'string' || typeof remote.crdtState !== 'string'
    || !base.contentJson || typeof base.contentMd !== 'string'
    || !isNoteCrdtSnapshot({ ...base, contentMd: base.contentMd })) return false
  const range = replacement(base.crdtState, local.crdtState)
  return !!range && range === replacement(base.crdtState, remote.crdtState)
    && containsNoteCrdtState(local.crdtState, base.crdtState)
    && containsNoteCrdtState(remote.crdtState, base.crdtState)
    && !containsNoteCrdtState(local.crdtState, remote.crdtState)
    && !containsNoteCrdtState(remote.crdtState, local.crdtState)
}

export const mergeNoteCrdtForSync = (local: Snapshot, remote: Snapshot, base?: Snapshot) => {
  if (local._deleted || remote._deleted || local.deletedAt || remote.deletedAt) return null
  let left: Y.Doc | null = null
  let right: Y.Doc | null = null
  try {
    left = verifiedDoc(local); right = verifiedDoc(remote)
    if (!left || !right) return null // Keep conflict copies for legacy/mixed clients.
    if (!left.getMap('focusgo').get('epoch') || left.getMap('focusgo').get('epoch') !== right.getMap('focusgo').get('epoch')) return null
    const ours = canonicalBody(yDocToProsemirrorJSON(left, field)) as JSONContent
    const theirs = canonicalBody(yDocToProsemirrorJSON(right, field)) as JSONContent
    const same = local.contentMd === remote.contentMd && stable(ours) === stable(theirs)
    const review = !same && !!base && sameReplacementRange(base, local, remote)
    Y.applyUpdate(left, Y.encodeStateAsUpdate(right), NOTE_CRDT_ORIGIN)
    let projected = noteCrdtProjection(left)
    if ((same || review) && stable(projected.contentJson) !== stable(theirs)) {
      // Keep both operation histories. Selecting only one document would let
      // the other open editor reintroduce the duplicate on the next keystroke.
      if (richDocToMarkdown(ours) !== local.contentMd || richDocToMarkdown(theirs) !== remote.contentMd) return null
      prosemirrorJSONToYXmlFragment(getNoteSchema(), theirs, left.getXmlFragment(field))
      projected = noteCrdtProjection(left)
      if (stable(projected.contentJson) !== stable(theirs)) return null
    }
    const document = { ...remote, ...projected, updatedAt: Math.max(Number(local.updatedAt) || 0, Number(remote.updatedAt) || 0) + 1 }
    return { document, review }
  } catch { return null } finally { left?.destroy(); right?.destroy() }
}

export const mergeNoteCrdt = (local: Snapshot, remote: Snapshot) => mergeNoteCrdtForSync(local, remote)?.document ?? null

// A second tab can hold an older editor document even while offline. Compare
// against the row inside its write transaction, before queuing the next push.
export const mergeConcurrentNoteEdit = (current: NoteItem, patch: NoteUpdateInput) => {
  const incoming = patch.contentMd
  if (!current.crdtState || !patch.crdtState || current.crdtState === patch.crdtState
    || typeof incoming !== 'string' || containsNoteCrdtState(patch.crdtState, current.crdtState)) return
  const merged = mergeNoteCrdt({ ...current }, { ...patch })
  if (!merged) return
  const { contentMd, contentJson, crdtState } = merged
  const language = (['en', 'zh'] as const).find(lang =>
    getNoteListText({ title: '', contentMd: incoming, excerpt: '' }, lang).title === patch.title)
  let title = patch.title ?? current.title
  if (language) {
    const previous = getNoteListText({ title: '', contentMd: current.contentMd, excerpt: '' }, language)
    title = current.title && current.title !== previous.title
      ? current.title
      : getNoteListText({ title: '', contentMd, excerpt: '' }, language).title
  }
  return { contentMd, contentJson, crdtState, title }
}
