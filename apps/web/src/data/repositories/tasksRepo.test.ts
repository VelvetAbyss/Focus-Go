// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../db'
import { dbService } from '../services/dbService'
import { syncStateRepo } from '../sync/repository'
import { resetRxdbSyncDatabase } from '../sync/rxdb'
import { taskNoteLinksRepo } from './taskNoteLinksRepo'
import { notesRepo } from './notesRepo'
import { tasksRepo } from './tasksRepo'
import { TASK_TRASH_RETENTION_MS, taskTrashRepo } from './taskTrashRepo'

describe('tasksRepo remove/restore', () => {
  beforeEach(async () => {
    await resetRxdbSyncDatabase()
    await db.delete({ disableAutoOpen: false })
    await db.open()
  })

  afterEach(async () => {
    await resetRxdbSyncDatabase()
    await db.delete({ disableAutoOpen: false })
  })

  it('claims a reminder once, preserves concurrent edits and rejects stale snooze or completion', async () => {
    const task = await tasksRepo.add({ title: 'Original', status: 'todo', priority: null, reminderAt: 800000 })
    await tasksRepo.update({ ...task, title: 'Changed elsewhere', description: 'Keep this' })
    const claims = await Promise.all([1, 2].map(at => tasksRepo.applyReminder(task, { type: 'fire', at })))
    const [shown] = claims.filter(row => row !== undefined)
    expect(claims.filter(Boolean)).toHaveLength(1)
    expect(shown).toMatchObject({ title: 'Changed elsewhere', description: 'Keep this' })
    const snoozed = await tasksRepo.applyReminder(shown!, { type: 'snooze', until: 1080000 })
    expect(snoozed).toMatchObject({ reminderAt: 1080000, reminderSnoozedUntil: 1080000 })
    expect(snoozed?.reminderFiredAt).toBeUndefined()
    expect(await tasksRepo.applyReminder(shown!, { type: 'complete' })).toBeUndefined()
    expect(await tasksRepo.applyReminder(task, { type: 'fire', at: 100 })).toBeUndefined()
    await tasksRepo.remove(task.id)
    expect(await tasksRepo.applyReminder(snoozed!, { type: 'fire', at: 1080000 })).toBeUndefined()
    expect(await tasksRepo.applyReminder(shown!, { type: 'snooze', until: 1100000 })).toBeUndefined()
    expect(await db.tasks.get(task.id)).toBeUndefined()
    expect(await tasksRepo.restoreFromTrash(task.id)).toMatchObject({ title: 'Changed elsewhere' })
  })

  it('defers a reminder while the same row awaits recovery from an interrupted pull', async () => {
    const task = await tasksRepo.add({ title: 'Pending', status: 'todo', priority: null, reminderAt: 10000 })
    await syncStateRepo.patch({ pendingRemoteApplies: { tasks: { accountId: 'test', ids: [task.id] } } })
    expect(await tasksRepo.applyReminder(task, { type: 'fire', at: 10001 })).toBeUndefined()
    expect((await db.tasks.get(task.id))?.reminderFiredAt).toBeUndefined()
    await syncStateRepo.patch({ pendingRemoteApplies: {} })
    expect(await tasksRepo.applyReminder(task, { type: 'fire', at: 10002 })).toMatchObject({ reminderFiredAt: 10002 })
  })

  it('applies drawer edits to the latest row without restoring cleared fields or deleted tasks', async () => {
    const task = await tasksRepo.add({ title: 'Title', status: 'todo', priority: null, reminderAt: 10000 })
    await tasksRepo.update({ ...task, reminderAt: undefined, description: 'New summary' })
    const saved = await tasksRepo.updateFields(task.id, { title: 'New title' })
    expect(saved.reminderAt).toBeUndefined()
    expect(saved).toMatchObject({ title: 'New title', description: 'New summary' })
    await tasksRepo.remove(task.id)
    await expect(tasksRepo.updateFields(task.id, { title: 'Stale' })).rejects.toThrow()
    expect(await db.tasks.get(task.id)).toBeUndefined()
  })

  it('completes a repeating reminder once under concurrent clicks', async () => {
    const task = await tasksRepo.add({
      title: 'Read', status: 'todo', priority: null, dueDate: '2030-02-12', reminderAt: 10000, reminderFiredAt: 9970,
      recurrence: { frequency: 'daily', interval: 1 },
    })
    const results = await Promise.all([1, 2].map(() => tasksRepo.applyReminder(task, { type: 'complete' })))
    expect(results.filter(Boolean)).toHaveLength(1)
    const saved = await db.tasks.get(task.id)
    expect(saved?.status).toBe('done')
    expect(saved?.recurrenceNextId).toBeTruthy()
    expect(await db.tasks.count()).toBe(2)
    expect((await db.domainEvents.toArray()).filter(event => event.type === 'task.completed')).toHaveLength(1)
  })

  it('puts a deleted task back with its id, content and note links', async () => {
    const task = await tasksRepo.add({ title: 'Follow up PO 8MT4877', status: 'doing', priority: 'high', tags: ['Lowes'] })
    const link = { id: `${task.id}:note-1`, taskId: task.id, noteId: 'note-1', order: 0, createdAt: 1, updatedAt: 1 }
    await db.taskNoteLinks.put(link)

    const removedLinks = await tasksRepo.remove(task.id)

    expect(removedLinks).toEqual([link])
    expect(await tasksRepo.list()).toHaveLength(0)
    expect(await db.taskNoteLinks.count()).toBe(0)

    const restored = await tasksRepo.restore(task, removedLinks)

    expect(restored.updatedAt).toBeGreaterThanOrEqual(task.updatedAt)
    const [listed] = await tasksRepo.list()
    expect(listed).toMatchObject({ id: task.id, title: 'Follow up PO 8MT4877', status: 'doing', priority: 'high', tags: ['Lowes'] })
    expect(await db.taskNoteLinks.get(link.id)).toMatchObject({ taskId: task.id, noteId: 'note-1' })
  })
})

describe('task trash', () => {
  beforeEach(async () => {
    await resetRxdbSyncDatabase()
    await db.delete({ disableAutoOpen: false })
    await db.open()
  })

  afterEach(async () => {
    await resetRxdbSyncDatabase()
    await db.delete({ disableAutoOpen: false })
  })

  it('keeps a deleted task with its links, and brings it back out', async () => {
    const task = await tasksRepo.add({ title: 'Ship the samples', status: 'todo', priority: null })
    const link = { id: `${task.id}:note-1`, taskId: task.id, noteId: 'note-1', order: 0, createdAt: 1, updatedAt: 1 }
    await db.taskNoteLinks.put(link)

    await tasksRepo.remove(task.id)

    const [entry] = await taskTrashRepo.list()
    expect(entry).toMatchObject({ id: task.id, task: { title: 'Ship the samples' }, links: [link] })

    const restored = await tasksRepo.restoreFromTrash(task.id)
    expect(restored?.id).toBe(task.id)
    expect(await tasksRepo.list()).toHaveLength(1)
    expect(await db.taskNoteLinks.get(link.id)).toBeTruthy()
    expect(await taskTrashRepo.list()).toEqual([])
    expect(await tasksRepo.restoreFromTrash(task.id)).toBeUndefined()
  })

  it('undo takes the task out of the trash too', async () => {
    const task = await tasksRepo.add({ title: 'Call the bank', status: 'todo', priority: null })
    const links = await tasksRepo.remove(task.id)
    await tasksRepo.restore(task, links)
    expect(await taskTrashRepo.list()).toEqual([])
  })

  it('forgets what has been there more than 30 days, newest first otherwise', async () => {
    const now = Date.now()
    const base = await tasksRepo.add({ title: 'base', status: 'todo', priority: null })
    await taskTrashRepo.keep({ ...base, id: 'old' }, [], now - TASK_TRASH_RETENTION_MS - 1000)
    await taskTrashRepo.keep({ ...base, id: 'older-ok' }, [], now - 5 * 86400000)
    await taskTrashRepo.keep({ ...base, id: 'new' }, [], now - 1000)
    expect((await taskTrashRepo.list(now)).map((entry) => entry.id)).toEqual(['new', 'older-ok'])
    expect(await db.taskTrash.get('old')).toBeUndefined()
  })

  it('restores a task whose project was deleted without the dangling project', async () => {
    const task = await tasksRepo.add({ title: 'Orphan', status: 'todo', priority: null, projectId: 'gone' })
    await tasksRepo.remove(task.id)
    const restored = await tasksRepo.restoreFromTrash(task.id)
    expect(restored?.projectId).toBeUndefined()
  })

  it('rolls back guarded completion if handing off the recurrence fails', async () => {
    const task = await tasksRepo.add({
      title: 'Review', status: 'todo', priority: null, dueDate: '2026-12-25',
      recurrence: { frequency: 'daily', interval: 1 },
    })
    const add = vi.spyOn(dbService.tasks, 'add').mockRejectedValueOnce(new Error('write failed'))
    try {
      await expect(tasksRepo.updateStatus(task.id, 'done', task.updatedAt)).rejects.toThrow('write failed')
    } finally {
      add.mockRestore()
    }
    expect(await db.tasks.get(task.id)).toEqual(task)
    const done = await tasksRepo.updateStatus(task.id, 'done', task.updatedAt)
    expect(done?.recurrenceNextId).toBeTruthy()
    const undone = await tasksRepo.updateStatus(task.id, 'todo', done!.updatedAt)
    expect(undone?.recurrence).toEqual(task.recurrence)
    expect(await db.tasks.count()).toBe(1)
  })

  it('does not trash the untouched next occurrence taken back on reopen', async () => {
    const task = await tasksRepo.add({ title: 'Weekly report', status: 'todo', priority: null, dueDate: new Date().toISOString().slice(0, 10), recurrence: { frequency: 'weekly', interval: 1 } })
    const done = await tasksRepo.updateStatus(task.id, 'done')
    expect(done?.recurrenceNextId).toBeTruthy()
    await tasksRepo.updateStatus(task.id, 'todo')
    expect(await taskTrashRepo.list()).toEqual([])
  })
})

describe('tasksRepo status side effects', () => {
  beforeEach(async () => {
    await resetRxdbSyncDatabase()
    await db.delete({ disableAutoOpen: false })
    await db.open()
  })

  afterEach(async () => {
    await resetRxdbSyncDatabase()
    await db.delete({ disableAutoOpen: false })
  })

  const dateKey = (offset: number) => {
    const now = new Date()
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  }

  it('finishing a repeating task creates the next one and hands it the rule', async () => {
    const task = await tasksRepo.add({ title: '交周报', status: 'todo', priority: null, dueDate: dateKey(0), recurrence: { frequency: 'weekly', interval: 1 } })

    const done = await tasksRepo.updateStatus(task.id, 'done')

    expect(done?.recurrence).toBeUndefined()
    expect(done?.recurrenceNextId).toBeTruthy()
    const next = (await tasksRepo.list()).find((item) => item.id === done?.recurrenceNextId)
    expect(next).toMatchObject({ title: '交周报', status: 'todo', dueDate: dateKey(7), recurrence: { frequency: 'weekly', interval: 1 } })

    // Re-applying the status must not spawn a second one.
    await tasksRepo.updateStatus(task.id, 'done')
    expect(await tasksRepo.list()).toHaveLength(2)
  })

  it('reopening takes back an untouched next occurrence and the rule with it', async () => {
    const task = await tasksRepo.add({ title: '浇花', status: 'todo', priority: null, dueDate: dateKey(0), recurrence: { frequency: 'daily', interval: 1 } })
    await tasksRepo.updateStatus(task.id, 'done')

    const reopened = await tasksRepo.updateStatus(task.id, 'todo')

    expect(reopened).toMatchObject({ status: 'todo', recurrence: { frequency: 'daily', interval: 1 } })
    expect(reopened?.recurrenceNextId).toBeUndefined()
    expect(await tasksRepo.list()).toHaveLength(1)
  })

  it('leaves a next occurrence that already has a life of its own', async () => {
    const task = await tasksRepo.add({ title: '浇花', status: 'todo', priority: null, dueDate: dateKey(0), recurrence: { frequency: 'daily', interval: 1 } })
    const done = await tasksRepo.updateStatus(task.id, 'done')
    const next = (await tasksRepo.list()).find((item) => item.id === done?.recurrenceNextId)!
    await new Promise((resolve) => setTimeout(resolve, 2))
    await tasksRepo.update({ ...next, title: '浇花（阳台）' })

    const reopened = await tasksRepo.updateStatus(task.id, 'todo')

    expect(reopened?.recurrence).toBeUndefined()
    expect(reopened?.recurrenceNextId).toBeUndefined()
    const remaining = await tasksRepo.list()
    expect(remaining).toHaveLength(2)
    expect(remaining.find((item) => item.id === next.id)?.recurrence).toEqual({ frequency: 'daily', interval: 1 })
  })

  it('dropping a repeating task skips to the next occurrence', async () => {
    const task = await tasksRepo.add({ title: '晨跑', status: 'todo', priority: null, dueDate: dateKey(0), recurrence: { frequency: 'daily', interval: 1 } })
    const dropped = await tasksRepo.updateStatus(task.id, 'dropped')
    expect(dropped?.recurrenceNextId).toBeTruthy()
    expect((await tasksRepo.list()).find((item) => item.id === dropped?.recurrenceNextId)?.dueDate).toBe(dateKey(1))
  })

  it('records when waiting started and forgets it on leaving; dropping leaves 今日', async () => {
    const task = await tasksRepo.add({ title: '等 Mac 回复', status: 'todo', priority: null, isToday: true })

    const waiting = await tasksRepo.updateStatus(task.id, 'waiting')
    expect(typeof waiting?.waitingSince).toBe('number')
    const again = await tasksRepo.updateStatus(task.id, 'waiting')
    expect(again?.waitingSince).toBe(waiting?.waitingSince)

    const resumed = await tasksRepo.updateStatus(task.id, 'doing')
    expect(resumed?.waitingSince).toBeUndefined()

    await tasksRepo.update({ ...resumed!, dropReason: 'old' })
    const dropped = await tasksRepo.updateStatus(task.id, 'dropped')
    expect(dropped).toMatchObject({ status: 'dropped', isToday: false, dropReason: 'old' })
    const restored = await tasksRepo.updateStatus(task.id, 'todo')
    expect(restored?.dropReason).toBeUndefined()
  })

  it('never persists a stale list over a concurrent removal', async () => {
    const task = await tasksRepo.add({ title: 'Legacy', status: 'todo', priority: null })
    const other = await tasksRepo.add({ title: 'Other', status: 'todo', priority: null })
    await db.tasks.put({ ...task, taskNoteContentMd: undefined, taskNoteContentJson: null, note: 'Legacy body' } as typeof task)
    const rows = await db.tasks.toArray()
    await tasksRepo.remove(other.id)
    const spy = vi.spyOn(db.tasks, 'toArray').mockResolvedValueOnce(rows)
    try {
      expect(await tasksRepo.list()).toContainEqual(expect.objectContaining({ id: task.id, taskNoteContentMd: 'Legacy body' }))
      expect(await db.tasks.get(other.id)).toBeUndefined()
      expect((await db.tasks.get(task.id))?.taskNoteContentMd).toBeUndefined()
    } finally {
      spy.mockRestore()
    }
  })

  it.each([false, true])('migrates once and respects the last unlink even after a stale task edit (trash %s)', async trash => {
    const task = await tasksRepo.add({ title: 'Legacy', status: 'todo', priority: null, taskNoteContentMd: 'Body' })
    const [a, b] = await Promise.all([taskNoteLinksRepo.listByTask(task.id), taskNoteLinksRepo.listByTask(task.id)])
    const noteId = 'task-note-' + task.id
    expect(a).toEqual(b)
    expect(a).toMatchObject([{ note: { id: noteId, contentMd: 'Body', createdAt: task.createdAt } }])
    expect((await db.domainEvents.toArray()).filter(row => row.type === 'note.created')).toHaveLength(0)
    await taskNoteLinksRepo.removeLink(task.id, noteId, trash)
    await tasksRepo.update({ ...task, title: 'Updated' })
    expect(await db.tasks.get(task.id)).toMatchObject({ taskNoteMigratedTo: noteId, taskNoteContentMd: 'Body' })
    expect(await taskNoteLinksRepo.listByTask(task.id)).toEqual([])
    expect(await db.notes.count()).toBe(1)
    expect(Boolean((await db.notes.get(noteId))?.deletedAt)).toBe(trash)
    if (trash) {
      await notesRepo.restore(noteId)
      expect(await taskNoteLinksRepo.listByTask(task.id)).toEqual([])
      expect((await db.notes.get(noteId))?.contentMd).toBe('Body')
    }
  })

  it('keeps a link while the corresponding note is still arriving', async () => {
    const task = await tasksRepo.add({ title: 'Linked', status: 'todo', priority: null })
    const link = await taskNoteLinksRepo.linkExistingNote(task.id, 'incoming')
    expect(await taskNoteLinksRepo.listByTask(task.id)).toEqual([])
    expect(await db.taskNoteLinks.get(link.id)).toEqual(link)
    await notesRepo.create({ id: 'incoming', contentMd: 'Ready' })
    expect(await taskNoteLinksRepo.listByTask(task.id)).toMatchObject([{ note: { contentMd: 'Ready' } }])
  })

  it('rolls back creation, migration and trash if a link write fails', async () => {
    const task = await tasksRepo.add({ title: 'Legacy', status: 'todo', priority: null, taskNoteContentMd: 'Body' })
    const fail = new Error('Link write failed')
    const put = vi.spyOn(db.taskNoteLinks, 'put').mockRejectedValueOnce(fail)
    try {
      await expect(taskNoteLinksRepo.createForTask(task.id)).rejects.toThrow(fail)
    } finally {
      put.mockRestore()
    }
    const add = vi.spyOn(db.taskNoteLinks, 'add').mockRejectedValueOnce(fail)
    try {
      await expect(taskNoteLinksRepo.listByTask(task.id)).rejects.toThrow(fail)
    } finally {
      add.mockRestore()
    }
    expect(await db.notes.count()).toBe(0)
    expect((await db.domainEvents.toArray()).filter(row => row.type === 'note.created')).toHaveLength(0)
    const [{ note, link }] = await taskNoteLinksRepo.listByTask(task.id)
    const remove = vi.spyOn(db.taskNoteLinks, 'delete').mockRejectedValueOnce(fail)
    try {
      await expect(taskNoteLinksRepo.removeLink(task.id, note.id, true)).rejects.toThrow(fail)
    } finally {
      remove.mockRestore()
    }
    expect((await db.notes.get(note.id))?.deletedAt).toBeNull()
    expect((await db.tasks.get(task.id))?.taskNoteMigratedTo).toBeUndefined()
    expect(await db.taskNoteLinks.get(link.id)).toEqual(link)
  })

  it.each(['trash', 'edit'])('preserves both versions after remote %s and replays the recovery idempotently', async action => {
    const original = await notesRepo.create({ title: 'Research', contentMd: 'Earlier body' })
    const linkedBase = { title: original.title, contentMd: original.contentMd, copyId: 'recovery' }
    if (action === 'trash') await notesRepo.softDelete(original.id)
    else await notesRepo.update(original.id, { contentMd: 'Remote body' })
    const remote = await db.notes.get(original.id)
    const patch = { contentMd: 'Local body', linkedBase }
    const [a, b] = await Promise.all([notesRepo.update(original.id, patch), notesRepo.update(original.id, patch)])
    expect(a?.id).toBe(linkedBase.copyId)
    expect(b?.id).toBe(a?.id)
    expect(await db.notes.count()).toBe(2)
    expect(await db.notes.get(original.id)).toEqual(remote)
    const copy = await db.notes.get(linkedBase.copyId)
    expect(copy).toMatchObject({ title: 'Research', contentMd: 'Local body', deletedAt: null })
    expect(copy).not.toHaveProperty('linkedBase')
    expect(await db.taskNoteLinks.count()).toBe(0)
    const next = await notesRepo.update(original.id, {
      linkedBase: { ...linkedBase, targetCopyId: linkedBase.copyId, copyId: 'next', contentMd: 'Local body' },
      contentMd: 'More typing during recovery',
    })
    expect(next).toMatchObject({ id: linkedBase.copyId, contentMd: 'More typing during recovery' })
    expect(await db.notes.get(original.id)).toEqual(remote)
  })

  it('merges changes to different linked note fields without producing a copy', async () => {
    const original = await notesRepo.create({ title: 'Initial', contentMd: 'Text' })
    await notesRepo.update(original.id, { title: 'Remote title' })
    const saved = await notesRepo.update(original.id, {
      contentMd: 'New text', linkedBase: { title: original.title, contentMd: original.contentMd, copyId: 'unused' },
    })
    expect(saved).toMatchObject({ id: original.id, title: 'Remote title', contentMd: 'New text' })
    expect(saved).not.toHaveProperty('linkedBase')
    expect(await db.notes.count()).toBe(1)
  })

  it('can acknowledge a committed draft copy after cleanup removes the original', async () => {
    const original = await notesRepo.create({ title: 'Title', contentMd: 'Text' })
    const draft = { contentMd: 'Unsent', linkedBase: { title: original.title, contentMd: original.contentMd, copyId: 'copy' } }
    await notesRepo.softDelete(original.id)
    await notesRepo.update(original.id, draft)
    await notesRepo.hardDelete(original.id)
    expect(await notesRepo.update(original.id, draft)).toMatchObject({ id: 'copy', contentMd: 'Unsent' })
    expect(await db.notes.count()).toBe(1)
  })

  it('can replay the next edit after a crash between committing a copy update and acknowledging it', async () => {
    const original = await notesRepo.create({ title: 'Project', contentMd: 'Local 1' })
    const copy = await notesRepo.create({ title: 'Project', contentMd: 'Local 2' })
    const draft = {
      contentMd: 'Local 3',
      linkedBase: { title: 'Project', contentMd: 'Local 1', targetCopyId: copy.id, copyId: 'next-copy' },
    }
    const saved = await notesRepo.update(original.id, draft)
    expect(saved).toMatchObject({ id: 'next-copy', contentMd: 'Local 3' })
    expect(await notesRepo.update(original.id, draft)).toEqual(saved)
    expect(await db.notes.get(copy.id)).toEqual(copy)
    expect(await db.notes.get(original.id)).toEqual(original)
    expect(await db.notes.count()).toBe(3)
  })

  it('recognizes a manual rename even when it matches the first line', async () => {
    const original = await notesRepo.create({ title: 'Project', contentMd: 'Seed' })
    await notesRepo.update(original.id, { title: 'Seed' })
    const saved = await notesRepo.update(original.id, {
      title: 'Project', contentMd: 'Project\n\nDetails', editorMode: 'document',
      linkedBase: { title: 'Project', contentMd: 'Seed', copyId: 'unused' },
    })
    expect(saved).toMatchObject({ id: original.id, title: 'Seed', contentMd: 'Project\n\nDetails' })
  })

  it('keeps an independent task rename when a rich editor sends its previous title', async () => {
    const original = await notesRepo.create({ title: 'Project', contentMd: 'Seed' })
    await notesRepo.update(original.id, { title: 'New project' })
    const saved = await notesRepo.update(original.id, {
      title: 'Project', contentMd: 'Added details', editorMode: 'document',
      linkedBase: { title: 'Project', contentMd: 'Seed', copyId: 'unused' },
    })
    expect(saved).toMatchObject({ id: original.id, title: 'New project', contentMd: 'Added details' })
    expect(await db.notes.count()).toBe(1)
  })

  it.each(['changed', 'trash'])('recovers a formatted local draft once when the task note is %s', async action => {
    const original = await notesRepo.create({ title: 'Project', contentMd: 'Seed', tags: ['Work'], collection: 'work' })
    const { createNoteCrdt, noteCrdtProjection } = await import('../sync/noteCrdt')
    const doc = createNoteCrdt({ type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'My draft', marks: [{ type: 'bold' }] }] },
    ] })
    const snapshot = noteCrdtProjection(doc)
    doc.destroy()
    const patch = {
      title: original.title, editorMode: 'document' as const, ...snapshot,
      linkedBase: { title: original.title, contentMd: original.contentMd, copyId: 'frozen' },
    }
    if (action === 'trash') await notesRepo.softDelete(original.id)
    else await notesRepo.update(original.id, { contentMd: 'Changed from the task panel' })
    const before = await db.notes.get(original.id)
    const result = await Promise.all([notesRepo.update(original.id, patch), notesRepo.update(original.id, patch)])
    expect(result[0]).toMatchObject({ id: 'frozen', ...snapshot, collection: 'work', tags: ['Work'] })
    expect(result[1]).toEqual(result[0])
    expect(await db.notes.count()).toBe(2)
    expect(await db.notes.get(original.id)).toEqual(before)
    expect(await db.notes.get('frozen')).not.toHaveProperty('linkedBase')
  })

  it('protects formatting-only changes and recognizes a copy even if sync reordered the keys', async () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph' }] }
    const original = await notesRepo.create({ title: 'Project', contentMd: 'Seed', contentJson: doc })
    const formatted = { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Seed', marks: [{ type: 'textStyle', attrs: { color: 'red' } }] }] },
    ] }
    await notesRepo.update(original.id, { contentJson: formatted })
    const draft = {
      title: 'Project', editorMode: 'document' as const, contentMd: 'Changed', contentJson: doc,
      linkedBase: { title: 'Project', contentMd: 'Seed', contentJson: doc, copyId: 'formatted-copy' },
    }
    const saved = await notesRepo.update(original.id, draft)
    expect(saved?.id).toBe('formatted-copy')
    expect((await db.notes.get(original.id))?.contentJson).toEqual(formatted)
    await db.notes.update('formatted-copy', { contentJson: { content: doc.content, type: 'doc' } })
    expect((await notesRepo.update(original.id, draft))?.id).toBe('formatted-copy')
    expect(await db.notes.count()).toBe(2)
  })

  it.each([true, false])('merges concurrent rich text exactly once with generated title=%s', async generated => {
    const { createNoteCrdt, noteCrdtProjection } = await import('../sync/noteCrdt')
    const body = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Seed' }] }] }
    const a = createNoteCrdt(body)
    const b = createNoteCrdt(body)
    const original = await notesRepo.create({ title: generated ? 'Seed' : 'Project', ...noteCrdtProjection(a) })
    const text = (doc: typeof a) => (doc.getXmlFragment('default').get(0) as import('yjs').XmlElement).get(0) as import('yjs').XmlText
    text(a).insert(0, 'Left ')
    text(b).insert(4, ' Right')
    await notesRepo.update(original.id, { ...noteCrdtProjection(b), title: generated ? 'Seed Right' : 'Project' })
    const draft = {
      title: generated ? 'Left Seed' : 'Project', ...noteCrdtProjection(a), editorMode: 'document' as const,
      linkedBase: { title: original.title, contentMd: 'Seed', copyId: 'unused' },
    }
    a.destroy()
    b.destroy()
    const saved = await notesRepo.update(original.id, draft)
    expect(saved).toMatchObject({ id: original.id, title: generated ? 'Left Seed Right' : 'Project', contentMd: 'Left Seed Right' })
    expect(await notesRepo.update(original.id, draft)).toEqual(saved)
    expect(await db.notes.count()).toBe(1)
  })

  it('blocks reset and sign out if only the editor journal contains the new body', async () => {
    const { unsavedNoteEdits } = await import('../../features/notes/model/unsavedNoteEdits')
    const { prepareLocalDataRemoval } = await import('../sync/safety')
    const { clearLocalUserData } = await import('../sync/repository')
    const owner = vi.spyOn(await import('../../store/auth'), 'getAuth').mockReturnValue({ user: { id: 'note-owner' } } as never)
    const original = await notesRepo.create({ title: 'Current', contentMd: 'Last saved' })
    await db.pendingSyncChanges.clear()
    await syncStateRepo.patch({ lastCloudConfirmedAt: Date.now(), cloudConfirmedAccountId: 'note-owner' })
    const edit = { id: original.id, at: Date.now(), patch: { contentMd: 'Not written yet' } }
    try {
      expect(unsavedNoteEdits.stash(edit)).toBe(true)
      await expect(prepareLocalDataRemoval(true)).rejects.toThrow('local_data_not_cloud_confirmed')
      await expect(clearLocalUserData()).rejects.toThrow('local_data_not_cloud_confirmed')
      expect(await db.notes.get(original.id)).toEqual(original)
      expect(unsavedNoteEdits.list()).toContainEqual(edit)
      unsavedNoteEdits.acknowledge(edit)
      await expect(prepareLocalDataRemoval(true)).resolves.toBeUndefined()

      // The source can be permanently removed while a continued edit
      // still targets the surviving recovery copy.
      const continued = { ...edit, id: 'removed', patch: {
        ...edit.patch, linkedBase: { title: original.title, contentMd: original.contentMd,
          targetCopyId: original.id, draftId: 'session', copyId: 'further-copy' },
      } }
      expect(unsavedNoteEdits.stash(continued)).toBe(true)
      await expect(prepareLocalDataRemoval(true)).rejects.toThrow('local_data_not_cloud_confirmed')
      await expect(clearLocalUserData(true)).rejects.toThrow('local_data_not_cloud_confirmed')
    } finally {
      unsavedNoteEdits.list().forEach(item => unsavedNoteEdits.acknowledge(item))
      owner.mockRestore()
    }
  })

  it('acknowledges a committed task edit again without a second note update', async () => {
    const note = await notesRepo.create({ title: 'Project', contentMd: 'Local' })
    const draft = {
      contentMd: 'Local',
      linkedBase: { title: 'Project', contentMd: 'Before edit', copyId: 'unused' },
    }
    const before = await db.domainEvents.count()
    expect(await notesRepo.update(note.id, draft)).toEqual(note)
    expect(await db.domainEvents.count()).toBe(before)
  })
})
