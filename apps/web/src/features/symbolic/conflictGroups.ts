import type { LocalSymbolicRecord } from '../../data/models/types'

/** A single offline save writes the profile, its history and the active selection. */
export function conflictGroups(conflicts: LocalSymbolicRecord[]) {
  const profiles = new Map<string, LocalSymbolicRecord[]>()
  for (const row of conflicts) {
    if (row.kind === 'birth-profile' && row.conflict === null && !row.deleted) profiles.set(row.id, [row])
  }
  const groups: LocalSymbolicRecord[][] = []
  for (const row of conflicts) {
    if (!row.deleted && row.conflict === null) {
      const payload = row.payload as { id?: string; activeProfileId?: string } | null
      const parentId = row.kind === 'profile-version' ? payload?.id : row.kind === 'settings' ? payload?.activeProfileId : null
      const group = parentId && profiles.get(parentId)
      if (group && group[0].ownerId === row.ownerId) {
        group.push(row)
        continue
      }
    }
    groups.push(profiles.get(row.id) ?? [row])
  }
  return groups
}
