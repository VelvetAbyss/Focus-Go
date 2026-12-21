import type {
  CrmCustomer,
  CrmDeal,
  CrmActivity,
  BookItem,
  DiaryEntry,
  DomainEvent,
  FeatureInstallation,
  FocusSession,
  FocusSettings,
  Habit,
  HabitLog,
  LifePerson,
  LifePodcast,
  LifeSubscription,
  MediaItem,
  NoteAppearanceSettings,
  NoteItem,
  NoteTag,
  ProjectItem,
  ProjectNoteLink,
  ProjectPerson,
  TaskNoteLink,
  SpendCategory,
  SpendEntry,
  StockItem,
  SyncedPreferences,
  TaskItem,
  TripRecord,
  UserSubscription,
  WidgetTodo,
} from '../models/types'

export const SYNC_ENTITY_TYPES = [
  'crmCustomers',
  'crmDeals',
  'crmActivities',
  'tasks',
  'notes',
  'noteTags',
  'noteAppearance',
  'widgetTodos',
  'focusSettings',
  'focusSessions',
  'diaryEntries',
  'spends',
  'spendCategories',
  'userSubscriptions',
  'featureInstallations',
  'projects',
  'projectPeople',
  'projectNoteLinks',
  'taskNoteLinks',
  'habits',
  'habitLogs',
  // Life feature tables (previously local-only)
  'books',
  'stocks',
  'media',
  'lifeSubscriptions',
  'lifePodcasts',
  'lifePeople',
  'trips',
  'syncedPreferences',
  'domainEvents',
] as const

export type SyncEntityType = (typeof SYNC_ENTITY_TYPES)[number]
export type SyncOp = 'upsert' | 'delete'
export type SyncStatus = 'idle' | 'syncing' | 'error' | 'blocked'

export type SyncEntityMap = {
  crmCustomers: CrmCustomer
  crmDeals: CrmDeal
  crmActivities: CrmActivity
  tasks: TaskItem
  notes: NoteItem
  noteTags: NoteTag
  noteAppearance: NoteAppearanceSettings
  widgetTodos: WidgetTodo
  focusSettings: FocusSettings
  focusSessions: FocusSession
  diaryEntries: DiaryEntry
  spends: SpendEntry
  spendCategories: SpendCategory
  userSubscriptions: UserSubscription
  featureInstallations: FeatureInstallation
  projects: ProjectItem
  projectPeople: ProjectPerson
  projectNoteLinks: ProjectNoteLink
  taskNoteLinks: TaskNoteLink
  habits: Habit
  habitLogs: HabitLog
  books: BookItem
  stocks: StockItem
  media: MediaItem
  lifeSubscriptions: LifeSubscription
  lifePodcasts: LifePodcast
  lifePeople: LifePerson
  trips: TripRecord
  syncedPreferences: SyncedPreferences
  domainEvents: DomainEvent
}

export type SyncPayload<T extends SyncEntityType = SyncEntityType> = SyncEntityMap[T] | ({ id: string; updatedAt: number } & Record<string, unknown>)

export type RemoteChange = { updatedAt: number; deleted: boolean; fields: string[] }

export type SyncState = {
  id: 'cloud-sync'
  status: SyncStatus
  lastPulledAt: number | null
  /** Set only after a successful full sync and no unacknowledged edits/conflicts. */
  lastCloudConfirmedAt?: number | null
  cloudConfirmedAccountId?: string | null
  /** Keep the interrupted full pull outstanding until a complete retry succeeds. */
  rateLimit?: { accountId: string; retryAt: number; claimed?: boolean } | null
  lastPushedAt: number | null
  lastError: string | null
  firstSyncResolved: boolean
  pendingFirstSync: boolean
  pendingEntityPush: boolean
  pendingBlobPush: boolean
  missingBlobPull: boolean
  migrationVersion: number
  restoreIntegrityStatus: 'idle' | 'verifying' | 'ready' | 'error'
  pendingLocalRecordCount: number
  pendingRemoteRecordCount: number
  /** IDs held until RxDB's resolved documents have reached the app's local tables. */
  pendingRemoteApplies?: Partial<Record<SyncEntityType, {
    accountId: string
    ids: string[]
    /** Original changes only. A retry may start with newer edits already in Dexie. */
    changes?: Record<string, RemoteChange>
  }>>
  createdAt: number
  updatedAt: number
}

export type SyncWireBlobContentType =
  | 'text/plain'
  | 'application/json'
  | 'image/webp'
  | 'image/png'
  | 'image/jpeg'
  | 'image/gif'

export type SyncWireBlobCompression = 'gzip' | 'none'

export type SyncWireBlob = {
  hash: string
  contentType: SyncWireBlobContentType
  compression: SyncWireBlobCompression
  rawByteLength: number
  byteLength: number
  dataBase64: string
}

export type SyncBlobCacheEntry = SyncWireBlob & {
  createdAt: number
  updatedAt: number
}

export type RxdbCheckpoint = {
  updatedAt: number
  id: string
  sequence?: number
}

export type RxdbPullRequest = {
  entityType: SyncEntityType
  checkpoint: RxdbCheckpoint | null
  limit: number
}

export type RxdbPullDocument<T extends SyncEntityType = SyncEntityType> = SyncPayload<T> & {
  _deleted?: boolean
  deletedAt?: number | null
}

export type RxdbPullResponse<T extends SyncEntityType = SyncEntityType> = {
  documents: Array<RxdbPullDocument<T>>
  checkpoint: RxdbCheckpoint | null
  blobs: SyncWireBlob[]
}

export type RxdbPushRow<T extends SyncEntityType = SyncEntityType> = {
  newDocumentState: RxdbPullDocument<T>
  assumedMasterState: RxdbPullDocument<T> | null
}

export type RxdbPushRequest<T extends SyncEntityType = SyncEntityType> = {
  entityType: T
  rows: Array<RxdbPushRow<T>>
  blobs: SyncWireBlob[]
}

export type RxdbPushResponse<T extends SyncEntityType = SyncEntityType> = {
  conflicts: Array<RxdbPullDocument<T>>
  blobs: SyncWireBlob[]
  quota: { usedBytes: number; payloadBytes: number; blobBytes: number; limitBytes: number }
}
