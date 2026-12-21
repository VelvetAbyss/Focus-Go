import { db } from '../db'
import type { NoteItem, TaskNoteLink } from '../models/types'
import { enqueueSyncOperationInBackground, requestSyncHandoff } from '../sync/repository'
import { readStoredTaskNote } from '../../features/tasks/model/taskNoteRichText'
import { buildNoteRecord } from '../services/DexieDatabaseService'
import { withBase } from './base'
import { notesRepo } from './notesRepo'
import { readLanguage } from '../../shared/prefs/preferences'

const buildLinkId = (taskId: string, noteId: string) => `${taskId}:${noteId}`

// Title for a note spun out of a task, in the app language.
const taskNoteTitle = (taskTitle: string | undefined) => {
  const seed = (taskTitle ?? '').trim().slice(0, 40)
  if (!seed) return ''
  return `${seed} · ${readLanguage() === 'zh' ? '笔记' : 'Note'}`
}

// Per-task in-flight migrations. Opening a task can call listByTask from
// more than one place at once (and twice under StrictMode); without this
// each caller saw "no links yet" and created its own copy of the note.
const legacyMigrations = new Map<string, Promise<boolean>>()

const sortByOrder = (links: TaskNoteLink[]) =>
  links.slice().sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order
    return a.createdAt - b.createdAt
  })

export const taskNoteLinksRepo = {
  async listByTask(taskId: string): Promise<Array<{ link: TaskNoteLink; note: NoteItem }>> {
    let links = await db.taskNoteLinks.where('taskId').equals(taskId).toArray()
    if (links.length === 0) {
      const migrated = await this.migrateLegacyForTask(taskId)
      if (migrated) {
        links = await db.taskNoteLinks.where('taskId').equals(taskId).toArray()
      }
    }
    if (!links.length) return []
    const ordered = sortByOrder(links)
    const notes = await db.notes.bulkGet(ordered.map(link => link.noteId))
    const items: Array<{ link: TaskNoteLink; note: NoteItem }> = []
    // Links and notes arrive independently. An absent note is not evidence
    // of deletion, and a read must never emit a link tombstone.
    ordered.forEach((link, index) => {
      const note = notes[index]
      if (note && !note.deletedAt) items.push({ link, note })
    })
    return items
  },

  async listLinksByNote(noteId: string): Promise<TaskNoteLink[]> {
    return db.taskNoteLinks.where('noteId').equals(noteId).toArray()
  },

  async createForTask(taskId: string, taskTitle?: string): Promise<{ link: TaskNoteLink; note: NoteItem }> {
    return db.transaction('rw', [db.tasks, db.notes, db.taskNoteLinks, db.domainEvents, db.pendingSyncChanges], async () => {
      if (!await db.tasks.get(taskId)) throw new Error('Task no longer exists')
      const note = await notesRepo.create({ title: taskNoteTitle(taskTitle), contentMd: '', collection: 'all-notes' })
      const link = await this.linkExistingNote(taskId, note.id)
      return { link, note }
    })
  },

  async linkExistingNote(taskId: string, noteId: string): Promise<TaskNoteLink> {
    const existing = await db.taskNoteLinks.where('taskId').equals(taskId).toArray()
    const dup = existing.find((row) => row.noteId === noteId)
    if (dup) return dup
    const nextOrder = existing.length === 0 ? 0 : Math.max(...existing.map((item) => item.order)) + 1
    const link: TaskNoteLink = {
      ...withBase({ taskId, noteId, order: nextOrder } satisfies Omit<TaskNoteLink, 'id' | 'createdAt' | 'updatedAt'>),
      id: buildLinkId(taskId, noteId),
    }
    await db.taskNoteLinks.put(link)
    enqueueSyncOperationInBackground('taskNoteLinks', 'upsert', link)
    return link
  },

  async removeLink(taskId: string, noteId: string, trashNote = false): Promise<void> {
    await db.transaction('rw', [db.tasks, db.taskNoteLinks, db.notes, db.pendingSyncChanges], async () => {
      const id = buildLinkId(taskId, noteId)
      if (!(await db.taskNoteLinks.get(id))) return
      const task = await db.tasks.get(taskId)
      if (task && !task.taskNoteMigratedTo && readStoredTaskNote(task).contentMd.trim()
        && await db.taskNoteLinks.where('taskId').equals(taskId).count() === 1) {
        // Remember a deliberate last unlink, even for migrations made by an
        // older client. Keep the original text for backups and Obsidian.
        await db.tasks.update(taskId, { taskNoteMigratedTo: noteId, updatedAt: Math.max(task.updatedAt + 1, Date.now()) })
      }
      if (trashNote && !await notesRepo.softDelete(noteId)) throw new Error('Note no longer exists')
      await db.taskNoteLinks.delete(id)
      requestSyncHandoff()
    })
  },

  /** Returns the links it removed, so undoing a task delete can put them back. */
  async unlinkAllForTask(taskId: string): Promise<TaskNoteLink[]> {
    const links = await db.taskNoteLinks.where('taskId').equals(taskId).toArray()
    if (links.length === 0) return []
    const deletedAt = Date.now()
    await db.taskNoteLinks.bulkDelete(links.map((link) => link.id))
    links.forEach((link) => {
      enqueueSyncOperationInBackground(
        'taskNoteLinks',
        'delete',
        { id: link.id, updatedAt: deletedAt, taskId: link.taskId, noteId: link.noteId },
        deletedAt,
      )
    })
    return links
  },

  /** Puts back links removed by unlinkAllForTask. A fresh updatedAt outranks the tombstone on the server. */
  async restoreLinks(links: TaskNoteLink[]): Promise<void> {
    if (links.length === 0) return
    const restoredAt = Date.now()
    const restored = links.map((link) => ({ ...link, updatedAt: restoredAt }))
    await db.taskNoteLinks.bulkPut(restored)
    restored.forEach((link) => enqueueSyncOperationInBackground('taskNoteLinks', 'upsert', link))
  },

  /**
   * Lazy per-task migration. Returns true if a NoteItem+link was created from the legacy field.
   */
  async migrateLegacyForTask(taskId: string): Promise<boolean> {
    const pending = legacyMigrations.get(taskId)
    if (pending) return pending
    const run = this.runLegacyMigration(taskId)
    legacyMigrations.set(taskId, run)
    try {
      return await run
    } finally {
      legacyMigrations.delete(taskId)
    }
  },

  async runLegacyMigration(taskId: string): Promise<boolean> {
    const task = await db.tasks.get(taskId)
    if (!task || task.taskNoteMigratedTo || !readStoredTaskNote(task).contentMd.trim()) return false
    // Wait for the current pull to deliver links and notes before checking
    // again. Never wait for the network inside the IndexedDB transaction.
    const { runBetweenSyncCycles } = await import('../sync/rxdb')
    return runBetweenSyncCycles(() => db.transaction('rw', [db.tasks, db.notes, db.taskNoteLinks, db.pendingSyncChanges], async () => {
      const current = await db.tasks.get(taskId)
      if (!current || current.taskNoteMigratedTo || await db.taskNoteLinks.where('taskId').equals(taskId).count()) return false
      const body = readStoredTaskNote(current)
      if (!body.contentMd.trim()) return false
      // Two tabs or offline devices migrating the same legacy field should
      // refer to one note. Never overwrite an existing or trashed copy.
      const noteId = 'task-note-' + taskId
      if (await db.notes.get(noteId)) return false
      // This is an existing document, not a user creation. Reuse the
      // source timestamps and title across languages, and avoid emitting
      // two note.created events with the same dedupe key on offline peers.
      const { createdAt, updatedAt } = current
      const note = buildNoteRecord({ id: noteId, title: current.title, contentMd: body.contentMd, contentJson: body.contentJson })
      await db.notes.add({ ...note, createdAt, updatedAt })
      await db.taskNoteLinks.add({ id: buildLinkId(taskId, noteId), taskId, noteId, order: 0, createdAt, updatedAt })
      requestSyncHandoff()
      return true
    }))
  },

  async migrateLegacyTaskNotes(): Promise<{ migrated: number; skipped: number }> {
    const tasks = await db.tasks.toArray()
    let migrated = 0
    let skipped = 0
    for (const task of tasks) {
      if (task.taskNoteMigratedTo || !readStoredTaskNote(task).contentMd.trim()) continue
      try {
        if (await this.migrateLegacyForTask(task.id)) migrated += 1
      } catch (error) {
        console.error('[taskNoteLinksRepo] migrate failed for task', task.id, error)
        skipped += 1
      }
    }
    return { migrated, skipped }
  },
}
