import { describe, expect, it } from 'vitest'
import { followUpPlan } from './followUpPlan'

const hours = { workEnd: 1080, workdays: [1, 2, 3, 4, 5] }
const ny = 'America/New_York'
const plan = (when: string, timeZone = ny, workStart = 540) =>
  followUpPlan(Date.parse(when), { timeZone, workStart }, 'Asia/Shanghai', hours)

describe('recipient working days', () => {
  it('skips New Year in New York and offers an earlier local close', () => {
    const result = plan('2026-12-29T23:00+08:00')
    expect(result).toMatchObject({
      remote: '2027-01-04 09:00',
      local: '2027-01-04 22:00',
      dueDate: '2027-01-04',
      reminderAt: Date.parse('2027-01-04T14:00Z'),
      earlier: Date.parse('2027-01-04T10:00Z'),
      skipped: [{ dateKey: '2027-01-01' }],
    })
  })
  it('uses the target DST offset and respects custom hours', () => {
    expect(plan('2027-03-11T15:00Z', ny, 510)?.local).toBe('2027-03-16 20:30')
  })
  it('begins with their date and keeps the local due date when the target crosses midnight', () => {
    const result = plan('2026-12-23T00:15+08:00', 'America/Los_Angeles')
    expect(result).toMatchObject({
      remote: '2026-12-28 09:00', local: '2026-12-29 01:00', dueDate: '2026-12-29',
      earlier: Date.parse('2026-12-28T10:00Z'),
    })
  })
  it('includes cross-year observance without applying US holidays to Canada', () => {
    expect(plan('2027-12-28T15:00Z')?.skipped[0].dateKey).toBe('2027-12-31')
    expect(plan('2027-12-28T15:00Z', 'America/Vancouver')?.remote).toBe('2027-12-31 09:00')
  })
  it('rejects invalid settings and never offers a reminder in the past', () => {
    expect(plan('2026-12-29T15:00Z', 'Unknown/City')).toBeNull()
    expect(plan('2026-12-29T15:00Z', ny, -1)).toBeNull()
    expect(followUpPlan(Date.parse('2026-12-29T15:00Z'), { timeZone: ny }, 'Asia/Shanghai',
      { ...hours, workdays: [2] })?.earlier).toBeUndefined()
  })
})
