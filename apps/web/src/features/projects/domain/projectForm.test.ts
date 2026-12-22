import { describe, expect, it, vi } from 'vitest'
import { projectDraft, projectSaveQueue } from './projectForm'

describe('project form saves', () => {
  const original = { ...projectDraft(), title: 'Original', startDate: '2026-12-22', nextAction: 'From a task' }

  it('skips unchanged drafts and only patches fields the user edited', async () => {
    const persist = vi.fn()
    const queue = projectSaveQueue(original)
    await queue.save({ ...original }, persist)
    expect(persist).not.toHaveBeenCalled()
    await queue.save({ ...original, title: '  Renamed ', startDate: '' }, persist)
    expect(persist).toHaveBeenCalledWith({ title: 'Renamed', startDate: undefined })
    expect(Object.keys(persist.mock.calls[0][0])).toEqual(['title', 'startDate'])
  })

  it('joins a pending autosave on close and serializes a later revision', async () => {
    const queue = projectSaveQueue(original)
    let release!: () => void
    const persist = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
    const draft = { ...original, title: 'First' }
    const pending = queue.save(draft, persist)
    expect(queue.save(draft, persist)).toBe(pending)
    const latest = queue.save({ ...original, title: 'Second' }, persist)
    expect(persist).toHaveBeenCalledTimes(1)
    release()
    await latest
    expect(persist.mock.calls).toEqual([[{ title: 'First' }], [{ title: 'Second' }]])
  })

  it('retries a failed save without marking the draft as persisted', async () => {
    const queue = projectSaveQueue(original)
    const draft = { ...original, goal: 'Deliver' }
    const persist = vi.fn().mockRejectedValueOnce(new Error('Storage unavailable'))
    await expect(queue.save(draft, persist)).rejects.toThrow('Storage unavailable')
    await queue.save(draft, persist)
    expect(persist.mock.calls).toEqual([[{ goal: 'Deliver' }], [{ goal: 'Deliver' }]])
  })

  it('applies a reversion made while the first change is saving', async () => {
    const queue = projectSaveQueue(original)
    const persist = vi.fn()
    await Promise.all([queue.save({ ...original, title: 'First' }, persist), queue.save(original, persist)])
    expect(persist.mock.calls).toEqual([[{ title: 'First' }], [{ title: 'Original' }]])
  })
})
