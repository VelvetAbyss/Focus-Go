import { TABLES } from '../../data/db/schema'
import type { ParsedLocalBackup } from './localBackup'

/** What a restore confirmation compares, in display order. Notes and diary entries in the trash don't count. */
export const BACKUP_SUMMARY_KINDS = [
  { kind: 'tasks', table: TABLES.tasks },
  { kind: 'projects', table: TABLES.projects },
  { kind: 'notes', table: TABLES.notes },
  { kind: 'diary', table: TABLES.diaryEntries },
  { kind: 'focus', table: TABLES.focusSessions },
  { kind: 'habits', table: TABLES.habits },
  { kind: 'spends', table: TABLES.spends },
  { kind: 'trips', table: TABLES.trips },
  { kind: 'tripAttachments', table: TABLES.tripAttachments },
  { kind: 'books', table: TABLES.books },
  { kind: 'customers', table: TABLES.crmCustomers },
  { kind: 'deals', table: TABLES.crmDeals },
  { kind: 'activities', table: TABLES.crmActivities },
] as const

export type BackupSummaryKind = (typeof BACKUP_SUMMARY_KINDS)[number]['kind']
export type BackupCounts = Record<BackupSummaryKind, number>

const isLive = (row: unknown) =>
  !(row && typeof row === 'object' && typeof (row as { deletedAt?: unknown }).deletedAt === 'number')

export const countRows = (tables: Record<string, unknown[] | undefined>): BackupCounts =>
  Object.fromEntries(
    BACKUP_SUMMARY_KINDS.map(({ kind, table }) => {
      const rows = tables[table]
      return [kind, Array.isArray(rows) ? rows.filter(isLive).length : 0]
    }),
  ) as BackupCounts

/** When the backup was taken and what it holds. */
export const summarizeBackup = (payload: ParsedLocalBackup): { createdAt: number | null; counts: BackupCounts } => {
  const source = 'manifest' in payload ? payload.manifest : payload
  return {
    createdAt: Number.isFinite(new Date(source.createdAt).getTime()) && source.createdAt > 0 ? source.createdAt : null,
    counts: countRows(source.db.tables as Record<string, unknown[]>),
  }
}

type CountableDatabase = { table: (name: string) => { toArray: () => Promise<unknown[]>; count?: () => Promise<number> } }

/** The same counts for what is on this device now. */
export const countLocalData = async (database: CountableDatabase): Promise<BackupCounts> => {
  const entries = await Promise.all(BACKUP_SUMMARY_KINDS.map(async ({ kind, table }) => {
    const source = database.table(table)
    // Count attachment keys without reading every file into memory.
    if (table === TABLES.tripAttachments && source.count) return [kind, await source.count()] as const
    return [kind, (await source.toArray()).filter(isLive).length] as const
  }))
  return Object.fromEntries(entries) as BackupCounts
}
