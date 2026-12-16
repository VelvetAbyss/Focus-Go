import { db } from '../db'
import type { NoteItem, ProjectNoteLink } from '../models/types'
import { requestSyncHandoff } from '../sync/repository'
import { finalizeDomainEvent } from '../events/domainEventsRepo'
import { publishDomainEvent } from '../events/publisher'
import { withBase } from './base'
import { projectTagName } from './projectsRepo'

const buildLinkId = (projectId: string, noteId: string) => `${projectId}:${noteId}`

export const projectNoteLinksRepo = {
  async syncProjectLinks(projectId: string) {
    // Serialize tag-based discovery with unlink so an older read can't recreate a removed link.
    const added = await db.transaction('rw', db.notes, db.projectNoteLinks, async () => {
      const [notes, links] = await Promise.all([
        db.notes.toArray(),
        db.projectNoteLinks.where('projectId').equals(projectId).toArray(),
      ])
      const tagName = projectTagName(projectId)
      const linked = new Set(links.map((link) => link.noteId))
      const missing = notes
        .filter((note) => !note.deletedAt && note.tags.includes(tagName) && !linked.has(note.id))
        .map((note) => ({
          ...withBase({
            projectId,
            noteId: note.id,
            tagName,
          } satisfies Omit<ProjectNoteLink, 'id' | 'createdAt' | 'updatedAt'>),
          id: buildLinkId(projectId, note.id),
        }))
      if (missing.length) await db.projectNoteLinks.bulkPut(missing)
      return missing.length
    })
    if (added) requestSyncHandoff()
  },
  async listByProject(projectId: string) {
    await this.syncProjectLinks(projectId)
    const [links, notes] = await Promise.all([
      db.projectNoteLinks.where('projectId').equals(projectId).toArray(),
      db.notes.toArray(),
    ])
    const noteMap = new Map(notes.map((note) => [note.id, note] as const))
    return links
      .map((link) => {
        const note = noteMap.get(link.noteId)
        if (!note || note.deletedAt) return null
        return { link, note }
      })
      .filter((item): item is { link: ProjectNoteLink; note: NoteItem } => Boolean(item))
      .sort((left, right) => right.note.updatedAt - left.note.updatedAt)
  },
  async remove(projectId: string, noteId: string) {
    const id = buildLinkId(projectId, noteId)
    const tag = projectTagName(projectId)
    const event = await db.transaction('rw', db.notes, db.projectNoteLinks, db.domainEvents, async () => {
      await db.projectNoteLinks.delete(id)
      const note = await db.notes.get(noteId)
      if (!note || note.deletedAt || !note.tags.includes(tag)) return
      const next = {
        ...note,
        tags: note.tags.filter((name) => name !== tag),
        updatedAt: Math.max(Date.now(), note.updatedAt + 1),
      }
      await db.notes.put(next)
      return publishDomainEvent({
        type: 'note.updated',
        occurredAt: next.updatedAt,
        subject: { domain: 'content', type: 'note', id: noteId },
        payload: { title: next.title, changedFields: ['tags'] },
        dedupeKey: `note.updated:${noteId}:${next.updatedAt}:tags`,
      })
    })
    // Sync capture persists both changes with the transaction, including the link tombstone.
    requestSyncHandoff()
    await finalizeDomainEvent(event)
  },
}
