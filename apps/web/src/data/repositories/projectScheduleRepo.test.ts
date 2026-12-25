// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { db } from '../db'
import { dbService } from '../services/dbService'
import { tasksRepo } from './tasksRepo'
import { saveProjectSchedule } from './projectScheduleRepo'
import { planProjectShift } from '../../features/projects/domain/projectReschedule'
import { resetRxdbSyncDatabase } from '../sync/rxdb'

beforeEach(async () => {
  await resetRxdbSyncDatabase()
  await db.delete({ disableAutoOpen: false })
  await db.open()
})
afterEach(async () => {
  vi.restoreAllMocks()
  await resetRxdbSyncDatabase()
  await db.delete({ disableAutoOpen: false })
})

async function setup() {
  const common = { projectId: 'p', status: 'todo' as const, priority: null }
  const first = await tasksRepo.add({
    ...common,
    title: 'Sample',
    dueDate: '2026-12-31',
    reminderAt: new Date(2026, 11, 31, 17).getTime(),
  })
  const second = await tasksRepo.add({
    ...common,
    title: 'Ship',
    startDate: '2027-01-01',
    endDate: '2027-01-04',
    dependencyTaskIds: [first.id],
  })
  const all = await tasksRepo.list()
  const { edits } = planProjectShift(all, first, 3, 'minimum', new Set())
  expect(edits).toHaveLength(2)
  return { first, second, all, edits }
}
it('updates the whole group and restores reminder and dates as a single undo', async () => {
  const { first, second, all, edits } = await setup()
  const reverse = await saveProjectSchedule(edits, all)
  expect((await db.tasks.get(first.id))?.dueDate).toBe('2027-01-03')
  expect((await db.tasks.get(second.id))?.startDate).toBe('2027-01-03')
  await saveProjectSchedule(reverse)
  expect(await db.tasks.get(first.id)).toMatchObject({ dueDate: first.dueDate, reminderAt: first.reminderAt })
  expect((await db.tasks.get(second.id))?.startDate).toBe(second.startDate)
})
it('rolls back a successful first write if the second fails', async () => {
  const { first, second, all, edits } = await setup()
  const original = dbService.tasks.update
  vi.spyOn(dbService.tasks, 'update').mockImplementation(async (task) => {
    if (task.id === second.id) throw new Error('Storage full')
    return original(task)
  })
  await expect(saveProjectSchedule(edits, all)).rejects.toThrow('Storage full')
  expect((await db.tasks.get(first.id))?.dueDate).toBe(first.dueDate)
})
it('rejects stale selections and leaves unrelated work intact on undo', async () => {
  const { first, second, all, edits } = await setup()
  await tasksRepo.updateFields(second.id, { startDate: '2027-01-02' })
  await expect(saveProjectSchedule(edits, all)).rejects.toThrow()
  expect((await db.tasks.get(first.id))?.dueDate).toBe(first.dueDate)
  const refreshed = await tasksRepo.list()
  const { edits: updated } = planProjectShift(refreshed, first, 3, 'minimum', new Set())
  const reverse = await saveProjectSchedule(updated, refreshed)
  await tasksRepo.updateFields(second.id, { startDate: '2027-01-04' })
  await expect(saveProjectSchedule(reverse)).rejects.toThrow()
  expect((await db.tasks.get(first.id))?.dueDate).toBe('2027-01-03')
})
it('rechecks external reminder collisions even when all selected tasks are unchanged', async () => {
  const { first, all, edits } = await setup()
  await tasksRepo.add({
    title: 'Elsewhere',
    status: 'todo',
    priority: null,
    projectId: 'q',
    reminderAt: edits[0].patch.reminderAt,
  })
  await expect(saveProjectSchedule(edits, all)).rejects.toThrow()
  expect((await db.tasks.get(first.id))?.dueDate).toBe(first.dueDate)
})
