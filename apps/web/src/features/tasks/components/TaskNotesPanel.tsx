import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import {
  ChevronLeft,
  ExternalLink,
  FileText,
  LayoutGrid,
  Link2Off,
  List,
  MoreHorizontal,
  Plus,
  Trash2,
  Maximize2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import ActiveIndicator from '../../../shared/motion/ActiveIndicator'
import { AppNumber } from '../../../shared/ui/AppNumber'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '../../../shared/ui/popover'
import { cn } from '@/lib/utils'
import type { NoteItem, TaskNoteLink } from '../../../data/models/types'
import { taskNoteLinksRepo } from '../../../data/repositories/taskNoteLinksRepo'
import { createId } from '../../../shared/utils/ids'
import { notesRepo, type NoteDraft } from '../../../data/repositories/notesRepo'
import { useI18n } from '../../../shared/i18n/useI18n'
import { formatRelativeTime } from '../../../shared/i18n/format'
import { useToast } from '../../../shared/ui/toast/toast'
import { recoveryDraft, unsavedNoteEdits } from '../../notes/model/unsavedNoteEdits'
import { onPrepareAppUpdate } from '../../../shared/runtime/updateLifecycle'
import { SYNC_DATA_UPDATED_EVENT, type SyncDataUpdatedDetail } from '../../../data/sync/constants'

export type NoteSaveState = 'saved' | 'saving' | 'retrying' | 'failed'
type PendingEdit = { patch: NoteDraft; at: number; backedUp: boolean; recovered?: boolean }

export type TaskNotesPanelProps = {
  flushRef?: MutableRefObject<(() => Promise<boolean>) | null>
  onSaveState?: (state: NoteSaveState) => void
  taskId: string
  taskTitle: string
  onOpenInNotes?: (noteId: string) => void
}

type ViewMode = 'stack' | 'cards' | 'focus'
type LinkedNote = { link: TaskNoteLink; note: NoteItem }

const VIEW_STORAGE_KEY = 'task_notes_view_v1'

const readStoredView = (): ViewMode => {
  if (typeof window === 'undefined') return 'stack'
  const stored = window.sessionStorage.getItem(VIEW_STORAGE_KEY)
  if (stored === 'stack' || stored === 'cards' || stored === 'focus') return stored
  return 'stack'
}

const truncate = (input: string, max: number) =>
  input.length <= max ? input : `${input.slice(0, max)}…`

// A local body invalidates the saved excerpt and word count. Keep the
// preview derived from the same text as the editor until storage catches up.
const withDraft = (note: NoteItem, patch: NoteDraft, at: number): NoteItem => ({
  ...note, ...patch, updatedAt: at,
  ...(patch.contentMd !== undefined ? { excerpt: '', wordCount: 0 } : {}),
})

const previewOf = (note: NoteItem) => {
  const source = note.excerpt?.trim() || note.contentMd?.trim() || ''
  return source.replace(/\n+/g, ' ')
}

const TaskNotesPanel = ({ taskId, taskTitle, onOpenInNotes, flushRef, onSaveState }: TaskNotesPanelProps) => {
  const { t } = useI18n()
  const toast = useToast()
  const [items, setItems] = useState<LinkedNote[]>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [retrying, setRetrying] = useState<'load' | 'save' | null>(null)
  const createLock = useRef(false)
  const panel = useRef<HTMLElement>(null)
  const focusEditor = useRef<string | null>(null)
  const retryButton = useRef<HTMLButtonElement | null>(null)
  const [view, setView] = useState<ViewMode>(() => readStoredView())
  const [focusedNoteId, setFocusedNoteId] = useState<string | null>(null)
  const [expandedStackIds, setExpandedStackIds] = useState<Set<string>>(new Set())
  const saveTimerRef = useRef<number | null>(null)
  const pending = useRef(new Map<string, PendingEdit>())
  const inFlight = useRef<Promise<boolean> | null>(null)
  const revision = useRef(0)
  const lastEdit = useRef(0)
  const notifyCopy = useRef<(id: string) => void>(() => {})
  useEffect(() => {
    notifyCopy.current = id => toast.push({
      variant: 'info', message: t('tasks.notes.savedCopy'),
      actionLabel: onOpenInNotes ? t('tasks.notes.openInNotes') : undefined,
      onAction: onOpenInNotes ? () => onOpenInNotes(id) : undefined,
    })
  }, [toast, t, onOpenInNotes])
  const mounted = useRef(false)
  const recentCopy = useRef<{ id: string; at: number } | null>(null)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      // If the drawer closes before the inline action can be read, carry
      // that action over to a toast. Never show both surfaces at once.
      const copy = recentCopy.current
      if (copy && Date.now() - copy.at < 2500) notifyCopy.current(copy.id)
      recentCopy.current = null
    }
  }, [])
  const [copyId, setCopyId] = useState<string | null>(null)
  const copied = useRef(new Map<string, string>())
  const detached = useRef(new Set<string>())
  const savedSinceRead = useRef(new Map<string, number>())
  const [loadFailed, setLoadFailed] = useState(false)
  const [failure, setFailure] = useState<'notes.saveFailed' | 'notes.saveFailedNoBackup' | null>(null)

  useEffect(() => {
    window.sessionStorage.setItem(VIEW_STORAGE_KEY, view)
  }, [view])

  const flushSaves = useCallback((): Promise<boolean> => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = null
    if (inFlight.current) return inFlight.current
    if (!pending.current.size) return Promise.resolve(true)

    const drain = async () => {
      // Keep entries until the corresponding write succeeds. Typing again
      // during a write replaces the entry and must survive the earlier ACK.
      let failed = false
      do {
        for (const [id, edit] of Array.from(pending.current)) {
          if (pending.current.get(id) !== edit) continue
          try {
            const saved = await notesRepo.update(id, edit.patch)
            if (!saved) throw new Error('Note unavailable')
            const latest = pending.current.get(id)
            if (latest && latest !== edit) {
              // Our delayed commit can postdate the next keystroke. Keep the
              // newer draft eligible for recovery if its own write fails.
              if (latest.patch.linkedBase) {
                latest.patch.linkedBase = {
                  ...latest.patch.linkedBase,
                  // Advance only fields that this write actually committed.
                  // An independent remote field may be new to the editor.
                  ...(edit.patch.title === saved.title ? { title: saved.title } : {}),
                  ...(edit.patch.contentMd !== undefined ? {
                    contentMd: edit.patch.contentMd, contentJson: edit.patch.contentJson ?? null,
                  } : {}),
                  unverified: false,
                  ...(saved.id !== id ? { targetCopyId: saved.id } : {}),
                }
              }
              if (latest.at <= saved.updatedAt) {
                latest.at = Math.max(saved.updatedAt, lastEdit.current) + 1
                lastEdit.current = latest.at
              }
              latest.backedUp = unsavedNoteEdits.stash({ id, patch: latest.patch, at: latest.at })
              continue
            }
            unsavedNoteEdits.acknowledge({ id, ...edit })
            pending.current.delete(id)
            savedSinceRead.current.set(id, revision.current)
            if (saved.id !== id) {
              copied.current.set(id, saved.id)
              setItems(previous => previous.filter(entry => entry.note.id !== id))
              if (mounted.current) {
                recentCopy.current = { id: saved.id, at: Date.now() }
                setCopyId(saved.id)
              } else notifyCopy.current(saved.id)
            } else if (detached.current.delete(id)) {
              setItems(previous => previous.filter(entry => entry.note.id !== id))
            } else {
              setItems(previous => previous.map(entry => entry.note.id === id ? { ...entry, note: saved } : entry))
            }
          } catch {
            failed = true
          }
        }
      } while (!failed && pending.current.size)
      const unprotected = Array.from(pending.current.values()).some(edit => !edit.backedUp)
      setFailure(failed ? (unprotected ? 'notes.saveFailedNoBackup' : 'notes.saveFailed') : null)
      onSaveState?.(failed ? 'failed' : 'saved')
      return !failed
    }
    inFlight.current = drain().finally(() => { inFlight.current = null })
    return inFlight.current
  }, [onSaveState])

  useEffect(() => {
    if (flushRef) flushRef.current = flushSaves
    const detach = onPrepareAppUpdate(async () => {
      if (!await flushSaves()) throw new Error('Task note save failed')
    })
    const hide = () => { void flushSaves() }
    const visibility = () => { if (document.visibilityState === 'hidden') hide() }
    window.addEventListener('pagehide', hide)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      detach()
      window.removeEventListener('pagehide', hide)
      document.removeEventListener('visibilitychange', visibility)
      if (flushRef) flushRef.current = null
      hide()
    }
  }, [flushRef, flushSaves])

  const loadItems = useCallback(async () => {
    const request = ++revision.current
    try {
      const fetched = await taskNoteLinksRepo.listByTask(taskId)
      if (request !== revision.current) return
      const recovered = new Map(unsavedNoteEdits.list().map(edit => [edit.id, edit]))
      let replay = false
      const rows = fetched.map(entry => {
        const { note } = entry
        const edit = recovered.get(note.id)
        if (!pending.current.has(note.id) && edit) {
          pending.current.set(note.id, { ...edit, patch: recoveryDraft(edit, note), backedUp: true, recovered: true })
          lastEdit.current = Math.max(lastEdit.current, edit.at)
          replay = true
        }
        const draft = pending.current.get(note.id)
        return draft ? { ...entry, note: withDraft(note, draft.patch, draft.at) } : entry
      })
      setLoadFailed(false)
      detached.current = new Set([...pending.current.keys()].filter(id => !rows.some(row => row.note.id === id)))
      setItems(previous => {
        const byId = new Map(previous.map(item => [item.note.id, item]))
        // A read that started before a save may finish after its ACK.
        const fresh = rows.map(item => {
          const current = byId.get(item.note.id)
          return current && (savedSinceRead.current.get(item.note.id) ?? 0) >= request ? { ...item, note: current.note } : item
        })
        // Keep an unsaved draft visible if a remote unlink arrives mid-edit.
        return fresh.concat(previous.filter(item => pending.current.has(item.note.id) && !fresh.some(row => row.note.id === item.note.id)))
      })
      if (replay) {
        onSaveState?.('saving')
        void flushSaves()
      }
    } catch {
      if (request === revision.current) setLoadFailed(true)
    } finally {
      if (request === revision.current) setLoading(false)
    }
  }, [taskId, flushSaves, onSaveState])

  useEffect(() => {
    const invalidateRead = () => { revision.current++ }
    const onSync = (event: Event) => {
      const topic = (event as CustomEvent<SyncDataUpdatedDetail>).detail?.topic
      if (!topic || topic === 'all' || topic === 'notes' || topic === 'taskNoteLinks' || topic === 'tasks') void loadItems()
    }
    window.addEventListener(SYNC_DATA_UPDATED_EVENT, onSync)
    void loadItems()
    return () => {
      invalidateRead()
      window.removeEventListener(SYNC_DATA_UPDATED_EVENT, onSync)
    }
  }, [loadItems, copyId])

  // When the alert disappears, keep keyboard users in this panel. Do not
  // take focus back if they already moved on while the write was pending.
  useLayoutEffect(() => {
    if (retrying || !retryButton.current) return
    const button = retryButton.current
    retryButton.current = null
    if (button.isConnected || document.activeElement !== document.body) return
    const editors = panel.current?.querySelectorAll('textarea')
    const target = editors?.length === 1 ? editors[0] : panel.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
    target?.focus({ preventScroll: true })
    target?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' })
  }, [retrying])

  const retry = async (action: 'load' | 'save', button: HTMLButtonElement) => {
    if (retrying) return
    if (document.activeElement === button) retryButton.current = button
    setRetrying(action)
    if (action === 'save') onSaveState?.('retrying')
    try {
      if (action === 'load') await loadItems()
      else await flushSaves()
    } finally {
      setRetrying(null)
    }
  }

  const retryNotice = (action: 'load' | 'save', message: string) => {
    const busy = retrying === action
    return (
      <div role="alert" aria-busy={busy} className={cn(
        'fg-reveal mb-3 flex flex-wrap items-center justify-between gap-2 text-label',
        busy ? 'text-[color:var(--ink-2)]' : 'text-tone-urgent',
      )}>
        {/* Reserve the wrapped message so retry stays under the pointer. */}
        <span className="grid">
          <span className={cn('col-start-1 row-start-1', busy && 'invisible')}>{message}</span>
          {busy && <span className="fg-reveal col-start-1 row-start-1">
            {action === 'save' ? t('modules.note.saveState.saving') : t('notes.loading')}
          </span>}
        </span>
        <Button size="sm" variant="outline" aria-disabled={!!retrying} aria-busy={busy}
          onClick={event => void retry(action, event.currentTarget)}>
          {t('error.retry')}
        </Button>
      </div>
    )
  }

  const scheduleSave = useCallback((id: string, patch: { title?: string; contentMd?: string }) => {
    const prior = pending.current.get(id)
    const previous = prior?.patch
    const source = items.find(entry => entry.note.id === id)?.note
    if (!source) return
    copied.current.delete(id)
    // Markdown supersedes any rich text, CRDT snapshot and derived stats
    // recovered from the full editor. A title-only edit preserves them.
    const keepTitle = previous?.title !== undefined &&
      !(previous.editorMode === 'document' && previous.title === previous.linkedBase?.title)
    const merged: NoteDraft = patch.contentMd === undefined ? { ...previous, ...patch }
      : { ...(keepTitle ? { title: previous.title } : {}), ...patch }
    // A different tab may already have replayed the previous draft. Give
    // each new edit its own retry id, even while updating a prior copy.
    const base = previous?.linkedBase
    const copyId = createId()
    merged.linkedBase = {
      ...(base ?? { title: source.title, contentMd: source.contentMd, contentJson: source.contentJson ?? null }),
      // A replay can originate from a different, still active editor.
      // Only edits made in this panel may share its storage key.
      draftId: prior?.recovered ? copyId : base?.draftId ?? copyId,
      copyId,
    }
    const at = Math.max(Date.now(), lastEdit.current + 1)
    lastEdit.current = at
    const backedUp = unsavedNoteEdits.stash({ id, patch: merged, at })
    if (backedUp && prior?.recovered) unsavedNoteEdits.acknowledge({ ...prior, id })
    pending.current.set(id, { patch: merged, at, backedUp })
    onSaveState?.('saving')
    setItems(previous => previous.map(entry => entry.note.id === id
      ? { ...entry, note: withDraft(entry.note, patch, at) }
      : entry))
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => { void flushSaves() }, 250)
  }, [flushSaves, onSaveState, items])

  const openInNotes = async (noteId: string) => {
    const editing = pending.current.has(noteId)
    if (!await flushSaves()) return
    const target = editing ? copied.current.get(noteId) ?? noteId : noteId
    if (target === recentCopy.current?.id) recentCopy.current = null
    onOpenInNotes?.(target)
  }

  useLayoutEffect(() => {
    if (!focusEditor.current || focusEditor.current !== focusedNoteId) return
    focusEditor.current = null
    if (view === 'focus' && document.activeElement === document.body) {
      const editor = panel.current?.querySelector('textarea')
      editor?.focus({ preventScroll: true })
      editor?.scrollIntoView?.({ block: 'center', behavior: 'instant' })
    }
  }, [focusedNoteId, view])

  const handleCreate = async () => {
    if (createLock.current || loading) return
    createLock.current = true
    setCreating(true)
    try {
      if (!await flushSaves() || !mounted.current) return
      const { link, note } = await taskNoteLinksRepo.createForTask(taskId, taskTitle)
      revision.current++
      setItems(prev => [...prev.filter(item => item.note.id !== note.id), { link, note }])
      focusEditor.current = note.id
      setFocusedNoteId(note.id)
      setView('focus')
    } catch {
      toast.push({ variant: 'error', title: t('tasks.notes.createNote'), message: t('tasks.drawer.retryHint') })
    } finally {
      createLock.current = false
      setCreating(false)
    }
  }

  const remove = async (noteId: string, trash: boolean) => {
    if (trash && !window.confirm(t('tasks.notes.confirmDelete'))) return
    const editing = pending.current.has(noteId)
    if (!await flushSaves() || (editing && copied.current.has(noteId))) return
    try {
      await taskNoteLinksRepo.removeLink(taskId, noteId, trash)
      revision.current++
      setItems(prev => prev.filter(entry => entry.note.id !== noteId))
      if (focusedNoteId === noteId) setFocusedNoteId(null)
    } catch {
      toast.push({ variant: 'error', title: t('tasks.drawer.updateFailed'), message: t('tasks.drawer.retryHint') })
    }
  }
  const handleUnlink = (id: string) => remove(id, false)
  const handleDelete = (id: string) => remove(id, true)

  const toggleStackExpanded = (noteId: string) => {
    setExpandedStackIds((prev) => {
      const next = new Set(prev)
      if (next.has(noteId)) next.delete(noteId)
      else next.add(noteId)
      return next
    })
  }

  const focusedItem = useMemo(
    () => items.find((entry) => entry.note.id === focusedNoteId) ?? items[0] ?? null,
    [focusedNoteId, items],
  )

  useEffect(() => {
    if (view === 'focus' && !focusedNoteId && items.length > 0) {
      setFocusedNoteId(items[0].note.id)
    }
  }, [focusedNoteId, items, view])

  return (
    <section
      ref={panel}
      className="task-detail-card task-detail-card--side tdv2-section-enter rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] p-4 shadow-[var(--shadow-card)]"
      style={{ animationDelay: '100ms' }}
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="task-detail-kicker">{t('tasks.notes.title')}</p>
          <div className="mt-0.5 flex items-center gap-2">
            <h2 className="task-detail-title">{t('tasks.notes.title')}</h2>
            {items.length > 0 ? (
              <span className="rounded-full bg-[color:var(--bg-muted)] px-2 py-0.5 text-meta font-bold tabular-nums text-[color:var(--text-secondary)]">
                <AppNumber value={items.length} />
              </span>
            ) : null}
          </div>
        </div>
        <Button
          size="sm"
          disabled={loading || creating}
          aria-busy={creating}
          onClick={() => void handleCreate()}
          className="h-8 shrink-0 rounded-full bg-[var(--text-primary)] px-3 text-meta font-semibold text-[var(--bg-elevated)] hover:bg-[var(--cta-bg-hover)]"
        >
          <Plus className="mr-1 h-3.5 w-3.5" />
          {t('tasks.notes.createNote')}
        </Button>
      </div>

      {copyId && (
        <div className="fg-reveal mb-3 flex flex-wrap items-center justify-between gap-2 text-label" role="status">
          <span>{t('tasks.notes.savedCopy')}</span>
          {onOpenInNotes && <Button size="sm" variant="outline" onClick={() => void openInNotes(copyId)}>{t('tasks.notes.openInNotes')}</Button>}
        </div>
      )}
      {loadFailed && retryNotice('load', t('tasks.flow.loadFailed'))}
      {failure && retryNotice('save', t(failure))}
      <div
        role="group"
        aria-label={t('tasks.notes.title')}
        className="mb-3 inline-flex max-w-full items-center gap-0.5 rounded-full border border-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] bg-[color:var(--bg-muted)] p-0.5 [--indicator-bg:var(--text-primary)] [--indicator-radius:999px]"
      >
        <ActiveIndicator />
        {([
          { key: 'stack', label: t('tasks.notes.viewStack'), Icon: List },
          { key: 'cards', label: t('tasks.notes.viewCards'), Icon: LayoutGrid },
          { key: 'focus', label: t('tasks.notes.viewFocus'), Icon: Maximize2 },
        ] as const).map(({ key, label, Icon }) => (
          <button
            key={key}
            type="button"
            aria-label={label}
            aria-pressed={view === key}
            onClick={() => setView(key)}
            className={cn(
              'inline-flex min-h-8 min-w-9 items-center justify-center gap-1 rounded-full px-2.5 py-1 text-meta font-semibold transition-colors',
              view === key
                ? 'text-[var(--bg-elevated)]'
                : 'text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]',
            )}
            title={label}
          >
            <Icon className="h-3 w-3" />
            <span className="hidden md:inline">{label}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="rounded-[var(--radius-md)] border border-dashed border-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] bg-[color:var(--bg-muted)] px-4 py-6 text-center text-label text-[color:var(--text-secondary)]">
          …
        </div>
      ) : loadFailed && !items.length ? null : items.length === 0 ? (
        <div className="rounded-[var(--radius-md)] border border-dashed border-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] bg-[color:var(--bg-muted)] px-4 py-6 text-center">
          <FileText className="mx-auto h-6 w-6 text-[color:var(--text-secondary)]" />
          <p className="mt-2 text-ui font-semibold text-[color:var(--text-primary)]">
            {t('tasks.notes.empty')}
          </p>
          <p className="mt-1 text-meta text-[color:var(--text-secondary)]">
            {t('tasks.notes.emptyHint')}
          </p>
        </div>
      ) : view === 'stack' ? (
        <StackView
          items={items}
          expandedIds={expandedStackIds}
          onToggleExpand={toggleStackExpanded}
          onChange={scheduleSave}
          onUnlink={handleUnlink}
          onDelete={handleDelete}
          onOpenInNotes={onOpenInNotes ? openInNotes : undefined}
        />
      ) : view === 'cards' ? (
        <CardsView
          items={items}
          onOpen={(noteId) => {
            focusEditor.current = noteId
            setFocusedNoteId(noteId)
            setView('focus')
          }}
          onOpenInNotes={onOpenInNotes ? openInNotes : undefined}
          onUnlink={handleUnlink}
          onDelete={handleDelete}
        />
      ) : (
        <FocusView
          items={items}
          activeNoteId={focusedItem?.note.id ?? null}
          onSelect={setFocusedNoteId}
          onBack={() => setView('stack')}
          onChange={scheduleSave}
          onUnlink={handleUnlink}
          onDelete={handleDelete}
          onOpenInNotes={onOpenInNotes ? openInNotes : undefined}
        />
      )}
    </section>
  )
}

// ─── STACK VIEW ───
type StackViewProps = {
  items: LinkedNote[]
  expandedIds: Set<string>
  onToggleExpand: (noteId: string) => void
  onChange: (noteId: string, patch: { title?: string; contentMd?: string }) => void
  onUnlink: (noteId: string) => void
  onDelete: (noteId: string) => void
  onOpenInNotes?: (noteId: string) => void
}

const StackView = ({
  items,
  expandedIds,
  onToggleExpand,
  onChange,
  onUnlink,
  onDelete,
  onOpenInNotes,
}: StackViewProps) => {
  const { t, language } = useI18n()
  return (
    <div className="fg-reveal space-y-2">
      {items.map(({ note }) => {
        const expanded = expandedIds.has(note.id)
        const preview = previewOf(note)
        return (
          <div
            key={note.id}
            className="rounded-[var(--radius-md)] border border-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] bg-[color:var(--bg-muted)] p-3 transition-colors hover:border-[color-mix(in_srgb,var(--text-primary)_12%,transparent)]"
          >
            <div className="flex items-start gap-2">
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => onToggleExpand(note.id)}
                className="min-w-0 flex-1 text-left"
              >
                <p className="truncate text-ui font-semibold text-[color:var(--text-primary)]">
                  {note.title?.trim() || t('tasks.notes.untitled')}
                </p>
                {!expanded ? (
                  <p className="mt-1 line-clamp-2 text-label leading-relaxed text-[color:var(--text-secondary)]">
                    {preview || ' '}
                  </p>
                ) : null}
                <div className="mt-1.5 flex items-center gap-2 text-meta text-[color:var(--text-secondary)]">
                  <span>{formatRelativeTime(note.updatedAt, language, { maxDays: 30 })}</span>
                  {note.wordCount ? <span>· {note.wordCount}w</span> : null}
                </div>
              </button>
              <NoteCardMenu
                onOpenFocus={() => onOpenInNotes?.(note.id)}
                onUnlink={() => onUnlink(note.id)}
                onDelete={() => onDelete(note.id)}
                hideOpenFocus={!onOpenInNotes}
              />
            </div>
            {expanded ? (
              <div className="fg-reveal mt-3 space-y-2">
                <Input
                  value={note.title}
                  onChange={(event) => onChange(note.id, { title: event.target.value })}
                  placeholder={t('tasks.notes.untitled')}
                  className="h-8 rounded-[var(--radius-sm)] border-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] bg-[var(--bg-elevated)] text-ui"
                />
                <ClickToContinueTextarea
                  label={note.title || t('tasks.notes.untitled')}
                  value={note.contentMd}
                  onChange={(next) => onChange(note.id, { contentMd: next })}
                  minRows={6}
                />
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

// ─── CARDS VIEW ───
type CardsViewProps = {
  items: LinkedNote[]
  onOpen: (noteId: string) => void
  onOpenInNotes?: (noteId: string) => void
  onUnlink: (noteId: string) => void
  onDelete: (noteId: string) => void
}

const CardsView = ({ items, onOpen, onOpenInNotes, onUnlink, onDelete }: CardsViewProps) => {
  const { t, language } = useI18n()
  return (
    <div className="fg-reveal grid grid-cols-1 gap-2 sm:grid-cols-2">
      {items.map(({ note }) => (
        <div
          key={note.id}
          className="group relative min-w-0 rounded-[var(--radius-md)] border border-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] bg-[color:var(--bg-muted)] p-3 transition-all hover:border-[color-mix(in_srgb,var(--text-primary)_15%,transparent)] hover:shadow-sm"
        >
          <button type="button" onClick={() => onOpen(note.id)} className="block w-full text-left">
            <p className="truncate pr-7 text-ui font-semibold text-[color:var(--text-primary)]">
              {note.title?.trim() || t('tasks.notes.untitled')}
            </p>
            <p className="mt-1.5 line-clamp-4 text-meta leading-relaxed text-[color:var(--text-secondary)]">
              {truncate(previewOf(note), 200) || ' '}
            </p>
            <p className="mt-2 text-meta text-[color:var(--text-secondary)]">
              {formatRelativeTime(note.updatedAt, language, { maxDays: 30 })}
            </p>
          </button>
          <div className="absolute right-2 top-2 transition-opacity [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-within:opacity-100">
            <NoteCardMenu
              onOpenFocus={() => onOpenInNotes?.(note.id)}
              onUnlink={() => onUnlink(note.id)}
              onDelete={() => onDelete(note.id)}
              hideOpenFocus={!onOpenInNotes}
            />
          </div>
        </div>
      ))}
    </div>
  )
}

// ─── FOCUS VIEW ───
type FocusViewProps = {
  items: LinkedNote[]
  activeNoteId: string | null
  onSelect: (noteId: string) => void
  onBack: () => void
  onChange: (noteId: string, patch: { title?: string; contentMd?: string }) => void
  onUnlink: (noteId: string) => void
  onDelete: (noteId: string) => void
  onOpenInNotes?: (noteId: string) => void
}

const FocusView = ({
  items,
  activeNoteId,
  onSelect,
  onBack,
  onChange,
  onUnlink,
  onDelete,
  onOpenInNotes,
}: FocusViewProps) => {
  const { t } = useI18n()
  const active = items.find((entry) => entry.note.id === activeNoteId) ?? items[0]
  const selected = useRef<HTMLButtonElement>(null)
  // Reveal the active note within the picker only. Scrolling its ancestors
  // would also move the editor and the surrounding task drawer.
  useLayoutEffect(() => {
    const item = selected.current
    const picker = item?.parentElement
    if (!item || !picker) return
    const top = item.offsetTop
    const bottom = top + item.offsetHeight
    if (top < picker.scrollTop) picker.scrollTop = top
    else if (bottom > picker.scrollTop + picker.clientHeight) picker.scrollTop = bottom - picker.clientHeight
  }, [active?.note.id, items.length])

  return (
    <div className="rounded-[var(--radius-md)] border border-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] bg-[color:var(--bg-muted)] p-2">
      <div className="mb-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-meta font-semibold text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          {t('tasks.notes.backToList')}
        </button>
        {active ? (
          <NoteCardMenu
            onOpenFocus={() => onOpenInNotes?.(active.note.id)}
            onUnlink={() => onUnlink(active.note.id)}
            onDelete={() => onDelete(active.note.id)}
            hideOpenFocus={!onOpenInNotes}
          />
        ) : null}
      </div>

      <div className="flex gap-2">
        <div role="group" aria-label={t('tasks.notes.viewFocus')}
          className="relative flex max-h-[420px] w-14 shrink-0 flex-col gap-1.5 overflow-y-auto pr-1 [--indicator-radius:var(--radius-sm)] [--indicator-border:color-mix(in_srgb,var(--text-primary)_20%,transparent)]">
          <ActiveIndicator />
          {items.map(({ note }) => (
            <button
              key={note.id}
              type="button"
              ref={active?.note.id === note.id ? selected : undefined}
              aria-pressed={active?.note.id === note.id}
              aria-label={note.title || t('tasks.notes.untitled')}
              onClick={() => onSelect(note.id)}
              title={note.title || t('tasks.notes.untitled')}
              className={cn(
                'shrink-0 rounded-[var(--radius-sm)] border border-transparent px-0.5 py-2 text-center text-meta font-semibold leading-tight transition-colors',
                active?.note.id === note.id
                  ? 'text-[color:var(--text-primary)]'
                  : 'text-[color:var(--text-secondary)] hover:bg-[color-mix(in_srgb,var(--bg-elevated)_60%,transparent)]',
              )}
            >
              <FileText className="mx-auto h-3 w-3" />
              <span className="mt-1 block truncate">
                {note.title || t('tasks.notes.untitled')}
              </span>
            </button>
          ))}
        </div>

        <div className="min-w-0 flex-1">
          {active ? (
            <div key={active.note.id} className="fg-reveal flex flex-col gap-2">
              <Input
                value={active.note.title}
                onChange={(event) => onChange(active.note.id, { title: event.target.value })}
                placeholder={t('tasks.notes.untitled')}
                className="h-9 rounded-[var(--radius-sm)] border-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] bg-[var(--bg-elevated)] text-body font-semibold"
              />
              <ClickToContinueTextarea
                label={active.note.title || t('tasks.notes.untitled')}
                value={active.note.contentMd}
                onChange={(next) => onChange(active.note.id, { contentMd: next })}
                minRows={16}
                fillHeight
              />
            </div>
          ) : (
            <p className="px-4 py-8 text-center text-label text-[color:var(--text-secondary)]">
              {t('tasks.notes.noNoteSelected')}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── CLICK-TO-CONTINUE TEXTAREA ───
// Wraps a textarea so that clicking the blank space below the content focuses
// the textarea and moves the caret to the end — same UX as Notion / Bear / Word.
type ClickToContinueTextareaProps = {
  label: string
  value: string
  onChange: (next: string) => void
  minRows: number
  fillHeight?: boolean
}

const ClickToContinueTextarea = ({ label, value, onChange, minRows, fillHeight }: ClickToContinueTextareaProps) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  return (
    <div
      className={cn(
        'group/wrap relative cursor-text rounded-[var(--radius-md)] border border-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] bg-[var(--bg-elevated)] p-0 transition-colors focus-within:ring-1 focus-within:ring-rule-strong',
        fillHeight && 'flex min-h-[360px] flex-1',
      )}
      onMouseDown={(event) => {
        const target = event.target as HTMLElement | null
        // If user clicked directly on the textarea, let the native handler put
        // the caret where they clicked. Only act when they clicked the wrapper.
        if (target && target.tagName === 'TEXTAREA') return
        event.preventDefault()
        const node = textareaRef.current
        if (!node) return
        node.focus()
        const end = node.value.length
        node.setSelectionRange(end, end)
      }}
    >
      <textarea
        aria-label={label}
        ref={textareaRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={minRows}
        className={cn(
          'block w-full resize-none rounded-[var(--radius-md)] border-0 bg-transparent px-3 py-2 text-ui leading-6 text-[var(--text-primary)] outline-none focus-visible:ring-0',
          fillHeight && 'flex-1 max-sm:scroll-mt-20',
        )}
      />
    </div>
  )
}

// ─── SHARED MENU ───
type NoteCardMenuProps = {
  onOpenFocus: () => void
  onUnlink: () => void
  onDelete: () => void
  hideOpenFocus?: boolean
}

const NoteCardMenu = ({ onOpenFocus, onUnlink, onDelete, hideOpenFocus }: NoteCardMenuProps) => {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('tasks.notes.menu')}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[color:var(--text-secondary)] transition-colors hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)]"
          onClick={(event) => event.stopPropagation()}
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={4}
        className="w-[200px] rounded-[var(--radius-md)] border border-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] p-1 shadow-[var(--shadow-card-lg)]"
      >
        {!hideOpenFocus ? (
          <button
            type="button"
            onClick={() => { setOpen(false); onOpenFocus() }}
            className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-label hover:bg-[color:var(--surface-hover)]"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {t('tasks.notes.openInNotes')}
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => { setOpen(false); onUnlink() }}
          className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-label hover:bg-[color:var(--surface-hover)]"
        >
          <Link2Off className="h-3.5 w-3.5" />
          {t('tasks.notes.unlink')}
        </button>
        <button
          type="button"
          onClick={() => { setOpen(false); onDelete() }}
          className="flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2.5 py-2 text-left text-label text-tone-urgent hover:bg-tone-urgent-wash"
        >
          <Trash2 className="h-3.5 w-3.5" />
          {t('tasks.notes.deleteNote')}
        </button>
      </PopoverContent>
    </Popover>
  )
}

export default TaskNotesPanel
