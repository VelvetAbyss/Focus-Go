import type { TripItineraryDay } from '../../data/models/types'
import { getItemBounds, type TimeConflict } from './tripScheduling'

type Range = { start: number; end: number }
export type TimeBand = Range & {
  estimated: boolean
  estimatedOverlap: boolean
  overlaps: Range[]
  overlapMinutes: number
}

// Geometry is independent of the minimum tap height and same-start stacking of the vertical rail.
// Missing ends use the same one-hour estimate as detectConflicts. No dates are written here.
export function tripBands(day: TripItineraryDay, conflicts: TimeConflict[]) {
  const bands = new Map<string, TimeBand>()
  let from = Infinity,
    to = 0
  for (const item of day.items) {
    const { startMin, endMin } = getItemBounds(item)
    if (startMin == null) continue
    const end = endMin ?? startMin + 60
    if (!Number.isFinite(end) || end <= startMin) continue
    bands.set(item.id, {
      start: startMin,
      end,
      estimated: endMin == null,
      estimatedOverlap: false,
      overlaps: [],
      overlapMinutes: 0,
    })
    from = Math.min(from, startMin)
    to = Math.max(to, end)
  }
  for (const conflict of conflicts) {
    const a = bands.get(conflict.a),
      b = bands.get(conflict.b)
    if (!a || !b) continue
    const shared = { start: Math.max(a.start, b.start), end: Math.min(a.end, b.end) }
    if (shared.start >= shared.end) continue
    a.overlaps.push({ ...shared })
    b.overlaps.push({ ...shared })
    if (a.estimated || b.estimated) {
      a.estimatedOverlap = b.estimatedOverlap = true
    }
  }
  for (const band of bands.values()) {
    // A three-way overlap counts once on each activity.
    const merged: Range[] = []
    for (const range of band.overlaps.sort((a, b) => a.start - b.start)) {
      const prev = merged.at(-1)
      if (prev && prev.end >= range.start) prev.end = Math.max(prev.end, range.end)
      else merged.push(range)
    }
    band.overlaps = merged
    band.overlapMinutes = merged.reduce((sum, o) => sum + o.end - o.start, 0)
  }
  return { bands, from: bands.size ? Math.floor(from / 60) * 60 : 0, to: Math.ceil(to / 60) * 60 }
}
