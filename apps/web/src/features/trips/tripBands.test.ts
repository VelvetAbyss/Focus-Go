import { describe, expect, it } from 'vitest'
import type { TripItineraryDay, TripItineraryItem } from '../../data/models/types'
import { detectConflicts } from './tripScheduling'
import { tripBands } from './tripBands'

function bands(items: Partial<TripItineraryItem>[]) {
  const day: TripItineraryDay = {
    day: 1,
    date: '2026-12-20',
    label: 'Sunday',
    items: items.map((item, i) => ({
      id: String(i),
      type: 'spot',
      title: 'Activity',
      time: '',
      location: '',
      ...item,
    })),
  }
  return tripBands(day, detectConflicts(day))
}
describe('Timeline conflict bands', () => {
  it('unions nested conflicts and keeps separate gaps unshaded', () => {
    const {
      bands: rows,
      from,
      to,
    } = bands([
      { time: '09:00 – 13:00' },
      { startTime: '10:00', durationMin: 70 },
      { startTime: '10:10', durationMin: 20 },
      { startTime: '11:45', endTime: '12:00' },
      { startTime: '13:00', endTime: '14:00' },
      {},
    ])
    expect([from, to]).toEqual([540, 840])
    expect(rows.get('0')).toMatchObject({
      overlapMinutes: 85,
      overlaps: [
        { start: 600, end: 670 },
        { start: 705, end: 720 },
      ],
    })
    expect(rows.get('4')?.overlaps).toHaveLength(0)
    expect(rows.has('5')).toBe(false)
  })
  it('matches same-start estimates and does not wrap late arrivals to the morning', () => {
    const { bands: rows } = bands([{ startTime: '23:50' }, { startTime: '23:50', durationMin: 5 }])
    expect(rows.get('0')).toMatchObject({ end: 1490, estimated: true, overlapMinutes: 5 })
    expect(rows.get('1')).toMatchObject({ estimated: false, estimatedOverlap: true, overlapMinutes: 5 })
  })
  it('leaves unavailable or backwards bounds out of the scale', () => {
    expect(bands([{}, { startTime: '14:00', endTime: '10:00' }])).toMatchObject({ from: 0, to: 0 })
  })
})
