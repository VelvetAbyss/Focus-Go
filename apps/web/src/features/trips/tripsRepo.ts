import type { TripRecord } from '../../data/models/types'
import type { TripCreateInput, TripUpdateInput } from '@focus-go/core'
import { tripsRepo as persistedTripsRepo } from '../../data/repositories/tripsRepo'
import { createEmptyTripInput, pickDashboardTrip } from './tripData'
import { tripAttachmentsRepo } from './tripAttachmentsRepo'

const sortTrips = (rows: TripRecord[]) => [...rows].sort((left, right) => right.updatedAt - left.updatedAt || left.startDate.localeCompare(right.startDate))

// A quick return to the list must see the draft flushed by the departing editor.
// Also serialize read-modify-write updates with deletion in this tab.
let writes = Promise.resolve()
function enqueue<T>(write: () => Promise<T>) {
  const result = writes.then(write)
  writes = result.then(() => undefined, () => undefined)
  return result
}

export const tripsRepo = {
  async list(): Promise<TripRecord[]> {
    await writes
    const rows = await persistedTripsRepo.list()
    return sortTrips(rows)
  },
  async getPrimary(): Promise<TripRecord | null> {
    const rows = await this.list()
    return rows[0] ?? null
  },
  async getDashboardTrip(): Promise<TripRecord | null> {
    const rows = await this.list()
    return pickDashboardTrip(rows)
  },
  async getById(id: string): Promise<TripRecord | null> {
    const rows = await this.list()
    return rows.find((row) => row.id === id) ?? null
  },
  async create(input?: Partial<TripCreateInput>) {
    return persistedTripsRepo.create(createEmptyTripInput(input))
  },
  async update(id: string, patch: TripUpdateInput) {
    return enqueue(() => persistedTripsRepo.update(id, patch))
  },
  async remove(id: string) {
    await enqueue(() => persistedTripsRepo.remove(id))
    // Attachments are local-only blobs (outside the sync queue) — cascade clean.
    await tripAttachmentsRepo.removeByTrip(id).catch((error) => {
      console.error('[trips] failed to clean up attachments', error)
    })
  },
}
