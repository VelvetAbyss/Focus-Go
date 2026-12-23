import type { ProjectItem, ProjectPerson } from '../../../data/models/types'

type Field = 'fieldTitle' | 'fieldGoal' | 'fieldDescription' | 'fieldNextAction' | 'fieldRiskSummary' | 'pillOwner' | 'personDetailEyebrow'
export type ProjectMatch = { field: Field; before: string; match: string; after: string }

export const projectQuery = (search: string) => {
  const text = search.trim()
  // Match literal input (including punctuation), retaining the original spelling and offsets.
  return text ? new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu') : null
}

export function findProjectMatch(
  query: RegExp,
  project: Pick<ProjectItem, 'title' | 'goal' | 'description' | 'nextAction' | 'riskSummary'>,
  people: Pick<ProjectPerson, 'name'>[],
  ownerName?: string,
): ProjectMatch | undefined {
  const fields: [Field, string | undefined][] = [
    ['fieldTitle', project.title], ['fieldGoal', project.goal], ['fieldDescription', project.description],
    ['fieldNextAction', project.nextAction], ['fieldRiskSummary', project.riskSummary], ['pillOwner', ownerName],
  ]
  for (const person of people) fields.push(['personDetailEyebrow', person.name])
  for (const [field, text] of fields) {
    if (!text) continue
    const hit = query.exec(text)
    if (!hit) continue
    const match = hit[0]
    let before = text.slice(0, hit.index)
    let after = text.slice(hit.index + match.length)
    const left = Array.from(before)
    if (left.length > (field === 'fieldTitle' ? 20 : 10)) before = '…' + left.slice(-8).join('')
    if (field !== 'fieldTitle') {
      const right = Array.from(after)
      if (right.length > 36) after = right.slice(0, 36).join('') + '…'
    }
    return { field, before, match, after }
  }
}
