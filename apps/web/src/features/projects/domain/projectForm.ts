import type { ProjectItem } from '../../../data/models/types'
import { PROJECT_COLORS, resolveProjectColor } from '../../../shared/design/tokens'

export const projectDraft = (project?: ProjectItem | null) => ({
  title: project?.title ?? '',
  goal: project?.goal ?? '',
  description: project?.description ?? '',
  color: project ? resolveProjectColor(project) : PROJECT_COLORS[0],
  status: project?.status ?? 'planning',
  priority: project?.priority ?? 'medium',
  ownerId: project?.ownerId ?? 'unassigned',
  startDate: project?.startDate ?? '',
  dueDate: project?.dueDate ?? '',
  nextAction: project?.nextAction ?? '',
  riskSummary: project?.riskSummary ?? '',
})

type Draft = ReturnType<typeof projectDraft>

export const projectPayload = (draft: Draft) => ({
  ...draft,
  title: draft.title.trim(),
  ownerId: draft.ownerId === 'unassigned' ? undefined : draft.ownerId,
  startDate: draft.startDate || undefined,
  dueDate: draft.dueDate || undefined,
})

export type ProjectFormPayload = ReturnType<typeof projectPayload>
export type SaveProjectChanges = (patch: Partial<ProjectFormPayload>) => Promise<void> | void

// One queue per open editor. Compare with the last successful write, never with
// a pending one. Fields derived from tasks must stay untouched unless edited.
export function projectSaveQueue(initial: Draft) {
  let saved = projectPayload(initial)
  let pending: { draft: Draft; done: Promise<void> } | undefined

  function save(draft: Draft, persist: SaveProjectChanges) {
    if (pending?.draft === draft) return pending.done
    const next = projectPayload(draft)
    const previous = pending?.done
    const done = (async () => {
      if (previous) await previous.catch(() => undefined)
      const changes = Object.entries(next).filter(([key, value]) => value !== saved[key as keyof ProjectFormPayload])
      if (!changes.length) return
      await persist(Object.fromEntries(changes))
      saved = next
    })().finally(() => {
      if (pending?.done === done) pending = undefined
    })
    pending = { draft, done }
    return done
  }

  return { save, settle: () => pending?.done.catch(() => undefined) }
}
