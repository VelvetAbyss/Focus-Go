import { describe, it, expect } from 'vitest'
import type { TaskItem, ProjectPerson } from '../../../data/models/types'
import { delayPreview, downstream, projectInsights } from './projectInsights'
const task = (id: string, fields: Partial<TaskItem> = {}): TaskItem => ({
  id,
  createdAt: 1,
  updatedAt: 1,
  title: id,
  description: '',
  status: 'todo',
  priority: null,
  isToday: false,
  pinned: false,
  tags: [],
  subtasks: [],
  taskNoteBlocks: [],
  activityLogs: [],
  ...fields,
})
const owner: ProjectPerson = { id: 'a', name: 'Jo', roleType: 'owner', projectId: 'p', createdAt: 1, updatedAt: 1 }

describe('project insights', () => {
  it('distinguishes teams, manually blocked, unresolved dependencies and tasks ready today', () => {
    const first = task('first', { isToday: true, ownerId: 'a', collaboratorIds: ['a'] })
    const blocked = task('second', {
      dependencyTaskIds: ['first'],
      blockedByTaskIds: ['first'],
      isToday: true,
      collaboratorIds: ['a'],
    })
    const missing = task('missing', { dependencyTaskIds: ['lost'] })
    const rows = [
      first,
      blocked,
      missing,
      task('manual', { isBlocked: true }),
      task('resolved', { dependencyTaskIds: ['external'], isToday: true }),
    ]
    const result = projectInsights(rows, [...rows, task('external', { status: 'done' })], [owner])
    expect(result.ready.map((t) => t.id)).toEqual(['first', 'resolved'])
    expect(result.blockers).toEqual([{ task: first, count: 1 }])
    expect(result.blocked.map((t) => t.id)).toEqual(['second', 'missing', 'manual'])
    expect(result.members[0]).toMatchObject({ owns: [first], assists: [blocked] })
    expect(result.unassigned).toHaveLength(4)
  })
  it('does not simulate dates for indirect tasks, waiting follow-up dates or missing inputs', () => {
    const root = task('a', { endDate: '2026-12-11' })
    const next = (id: string, startDate?: string) => task(id, { startDate, dependencyTaskIds: ['a'] })
    const rows = [
      root,
      next('risk', '2026-12-12'),
      next('safe', '2026-12-17'),
      next('past', '2026-12-10'),
      next('undated'),
      task('maybe', { dependencyTaskIds: ['risk'] }),
    ]
    expect(delayPreview(rows, root).map((r) => r.reason)).toEqual([
      'conflict',
      'buffer',
      'existing',
      'unknown',
      'indirect',
    ])
    expect(delayPreview(rows, { ...root, status: 'waiting' })[0].reason).toBe('unknown')
    expect(rows[0].endDate).toBe('2026-12-11')
  })
  it('terminates even with cyclic legacy data', () => {
    const rows = [task('a', { dependencyTaskIds: ['b'] }), task('b', { blockedByTaskIds: ['a'] })]
    expect(downstream(rows, 'a')).toEqual([rows[1]])
  })
})
