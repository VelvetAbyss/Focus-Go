import { beforeEach, describe, expect, it, vi } from 'vitest'

const listMock = vi.fn()
const createMock = vi.fn()
const updateMock = vi.fn()
const removeMock = vi.fn()

vi.mock('../../data/repositories/tripsRepo', () => ({
  tripsRepo: {
    list: (...args: unknown[]) => listMock(...args),
    create: (...args: unknown[]) => createMock(...args),
    update: (...args: unknown[]) => updateMock(...args),
    remove: (...args: unknown[]) => removeMock(...args),
  },
}))

vi.mock('./tripAttachmentsRepo', () => ({ tripAttachmentsRepo: { removeByTrip: async () => {} } }))

import { tripsRepo } from './tripsRepo'

const makeTrip = (id: string, updatedAt: number) => ({
  id,
  createdAt: updatedAt - 1000,
  updatedAt,
  title: id,
  destination: 'Tokyo',
  startDate: '2026-04-18',
  endDate: '2026-04-24',
  status: 'Planning' as const,
  travelers: 2,
  budgetPlanned: 3200,
  budgetCurrency: 'USD',
  heroImage: 'https://example.com/hero.jpg',
  coverEmoji: '🗼',
  itinerary: [],
  transport: [],
  stays: [],
  food: [],
  budget: [],
  checklist: [],
  notes: '',
})

describe('feature tripsRepo', () => {
  beforeEach(() => {
    listMock.mockReset()
    createMock.mockReset()
    updateMock.mockReset()
    removeMock.mockReset()
  })

  it('returns the last updated trip for dashboard', async () => {
    listMock.mockResolvedValue([
      makeTrip('older', 10),
      makeTrip('newer', 20),
      makeTrip('latest', 30),
    ])

    await expect(tripsRepo.getDashboardTrip()).resolves.toMatchObject({ id: 'latest' })
  })

  it('returns trip by id when it exists', async () => {
    listMock.mockResolvedValue([
      makeTrip('trip_a', 10),
      makeTrip('trip_b', 20),
    ])

    await expect(tripsRepo.getById('trip_b')).resolves.toMatchObject({ id: 'trip_b' })
  })

  it('returns null when storage is empty', async () => {
    listMock.mockResolvedValue([])

    const trip = await tripsRepo.getPrimary()

    expect(createMock).not.toHaveBeenCalled()
    expect(trip).toBeNull()
  })

  it('creates an empty trip only when requested explicitly', async () => {
    createMock.mockImplementation(async (input) => ({
      id: 'created',
      createdAt: 1,
      updatedAt: 1,
      ...input,
    }))

    const trip = await tripsRepo.create()

    expect(createMock).toHaveBeenCalledTimes(1)
    expect(trip.id).toBe('created')
    expect(trip.title).toBe('Untitled Trip')
  })
})

describe('trip writes during navigation', () => {
  it('waits for the departing editor before reopening the trip', async () => {
    let finish!: () => void
    const row = makeTrip('a', 1)
    updateMock.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => {
        row.notes = 'last edit'
        resolve(row)
      }
    }))
    listMock.mockImplementationOnce(async () => [{ ...row }])
    const writing = tripsRepo.update(row.id, { notes: 'last edit' })
    const reopening = tripsRepo.getById(row.id)
    await Promise.resolve()
    finish()
    await writing
    await expect(reopening).resolves.toMatchObject({ notes: 'last edit' })
  })

  it('orders concurrent changes and allows the next write after a failed save', async () => {
    let fail!: () => void
    const order: string[] = []
    updateMock.mockImplementationOnce(() => new Promise((_, reject) => {
      fail = () => {
        order.push('failed')
        reject(new Error('storage unavailable'))
      }
    })).mockImplementationOnce(async () => { order.push('retried') })
    removeMock.mockImplementationOnce(async () => { order.push('removed') })
    const first = tripsRepo.update('a', { notes: 'first' })
    const second = tripsRepo.update('a', { notes: 'second' })
    const removal = tripsRepo.remove('a')
    await Promise.resolve()
    fail()
    await expect(first).rejects.toThrow('storage unavailable')
    await Promise.all([second, removal])
    expect(order).toEqual(['failed', 'retried', 'removed'])
  })
})
