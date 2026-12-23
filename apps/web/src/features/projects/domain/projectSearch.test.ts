import { describe, expect, it } from 'vitest'
import { findProjectMatch, projectQuery } from './projectSearch'

describe('project search', () => {
  const project = { title: 'North', goal: 'Station', description: 'İstanbul rail', nextAction: 'Ticket', riskSummary: 'Long shipping delay 🔎 [ETA]+ on Friday' }
  const match = (q: string) => findProjectMatch(projectQuery(q)!, project, [{ name: 'Taylor' }], 'Lena')

  it('treats punctuation literally and keeps case and Unicode offsets', () => {
    expect(projectQuery('   ')).toBeNull()
    expect(match(' [eta]+ ')).toMatchObject({ field: 'fieldRiskSummary', match: '[ETA]+', after: ' on Friday' })
    expect(match('RAIL')).toMatchObject({ before: 'İstanbul ', match: 'rail' })
    expect(match('.*')).toBeUndefined()
    expect(match('north station')).toBeUndefined()
    const long = { ...project, title: '✨'.repeat(60) + ' Alpha' }
    expect(findProjectMatch(projectQuery('alpha')!, long, [])?.before).toBe('…' + '✨'.repeat(7) + ' ')
  })

  it('identifies the matching field and prefers the project title', () => {
    expect(match('n')?.field).toBe('fieldTitle')
    expect(match('tay')?.field).toBe('personDetailEyebrow')
    expect(match('LENA')?.field).toBe('pillOwner')
    expect(match('tick')?.field).toBe('fieldNextAction')
    expect(match('station')?.field).toBe('fieldGoal')
  })
})
