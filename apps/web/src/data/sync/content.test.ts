import { describe, expect, it } from 'vitest'
import { decodeSyncPayload, encodeSyncPayload } from './content'

describe('encodeSyncPayload', () => {
  it('decodes a cleared note without references and preserves inline legacy notes and tombstones', async () => {
    const note = { id: 'n', createdAt: 1, updatedAt: 2, title: '', contentMd: '', contentJson: null,
      editorMode: 'document', collection: 'all-notes', tags: [], pinned: false }
    const { payload, blobs } = await encodeSyncPayload('notes', note as never)
    expect(blobs).toHaveLength(0)
    expect(payload).not.toHaveProperty('bodyRefs')
    const decode = (input: Record<string, unknown>) => decodeSyncPayload('notes', input, new Map())
    expect(await decode({ ...payload })).toMatchObject({ contentMd: '', contentJson: null, excerpt: '', wordCount: 0 })
    const legacy = { ...note, contentMd: 'Legacy inline body', crdtState: 'legacy' }
    expect(await decode(legacy)).toEqual(legacy)
    const tombstone = { id: note.id, updatedAt: 3, _deleted: true }
    expect(await decode(tombstone)).toEqual(tombstone)
  })

  it('roundtrips CRDT state through compressed content-addressed note blobs', async () => {
    const note = { id: 'crdt-note', createdAt: 1, updatedAt: 2, title: '', contentMd: 'body', contentJson: null,
      crdtState: 'encoded-yjs-update', editorMode: 'document', collection: 'all-notes', tags: [], pinned: false } as const
    const encoded = await encodeSyncPayload('notes', note as never)
    expect(encoded.payload).not.toHaveProperty('crdtState')
    expect(encoded.payload).toMatchObject({ bodyRefs: { crdtState: expect.any(String) } })
    const decoded = await decodeSyncPayload('notes', encoded.payload, new Map(encoded.blobs.map(blob => [blob.hash, blob])))
    expect(decoded).toMatchObject({ crdtState: note.crdtState, contentMd: note.contentMd })
  })
  it('drops invalid optional ids from note payloads', async () => {
    const encoded = await encodeSyncPayload('notes', {
      id: 'note-1',
      createdAt: 1,
      updatedAt: 2,
      userId: 'undefined',
      workspaceId: '  ',
      title: 'Note',
      contentMd: '',
      contentJson: null,
      editorMode: 'document',
      collection: 'all-notes',
      tags: [],
      excerpt: '',
      pinned: false,
      wordCount: 0,
      charCount: 0,
      paragraphCount: 0,
      imageCount: 0,
      fileCount: 0,
      headings: [],
      backlinks: [],
      deletedAt: null,
    })

    expect(encoded.payload).not.toHaveProperty('userId')
    expect(encoded.payload).not.toHaveProperty('workspaceId')
  })

  it('strips raw task note bodies after converting them to blob refs', async () => {
    const encoded = await encodeSyncPayload('tasks', {
      id: 'task-1',
      createdAt: 1,
      updatedAt: 2,
      title: 'Task',
      description: '',
      pinned: false,
      isToday: false,
      status: 'todo',
      priority: null,
      tags: [],
      subtasks: [],
      taskNoteBlocks: [],
      taskNoteContentMd: '# body',
      taskNoteContentJson: { type: 'doc' },
      activityLogs: [],
      userId: 'null',
      workspaceId: 'workspace-1',
    })

    expect(encoded.payload).not.toHaveProperty('taskNoteContentMd')
    expect(encoded.payload).not.toHaveProperty('taskNoteContentJson')
    expect(encoded.payload).toMatchObject({
      workspaceId: 'workspace-1',
      bodyRefs: {
        taskNoteContentMd: expect.any(String),
        taskNoteContentJson: expect.any(String),
      },
    })
    expect(encoded.payload).not.toHaveProperty('userId')
  })

  it('replaces stale task refs independently, preserving unrelated refs and repeatable wire snapshots', async () => {
    const base = { id: 't', taskNoteBlocks: [], bodyRefs: { taskNoteContentMd: 'old-md', taskNoteContentJson: 'old-json', other: 'keep' } }
    for (const body of [
      { taskNoteContentMd: 'New', taskNoteContentJson: null },
      { taskNoteContentMd: '', taskNoteContentJson: { type: 'doc' } },
      { taskNoteContentMd: '', taskNoteContentJson: null },
    ]) {
      const encoded = await encodeSyncPayload('tasks', { ...base, ...body } as never)
      expect(encoded.payload).toMatchObject({ bodyRefs: { other: 'keep' } })
      expect(encoded.blobs).toHaveLength(body.taskNoteContentMd || body.taskNoteContentJson ? 1 : 0)
      expect(JSON.stringify(encoded.payload)).not.toContain('old-')
      const read = await decodeSyncPayload('tasks', encoded.payload, new Map(encoded.blobs.map(blob => [blob.hash, blob])))
      const repeated = await encodeSyncPayload('tasks', read as never)
      expect(repeated.payload).toEqual(encoded.payload)
    }
  })
})
