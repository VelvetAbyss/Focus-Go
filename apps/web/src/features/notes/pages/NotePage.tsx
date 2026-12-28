import { notifyEditorCommit } from '../../../shared/navigation/editorCommits'
import { captureCopyFocus, restoreEditorFocus, type CopyFocus } from '../../../shared/util/restoreEditorFocus'
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { buildNoteDetailRoute } from '../../../app/routes/routes'
import { Button } from '../../../components/ui/button'
import { AppNumber } from '../../../shared/ui/AppNumber'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useSyncDataRefresh, useSyncStatus } from '../../../data/sync/service'
import { useIsLoggedIn } from '../../../store/auth'
import type { NoteAppearanceSettings, NoteItem, NoteTag, ProjectItem } from '../../../data/models/types'
import { noteAppearanceRepo } from '../../../data/repositories/noteAppearanceRepo'
import { noteTagsRepo } from '../../../data/repositories/noteTagsRepo'
import { notesRepo, type NoteDraft } from '../../../data/repositories/notesRepo'
import { projectsRepo } from '../../../data/repositories/projectsRepo'
import { taskNoteLinksRepo } from '../../../data/repositories/taskNoteLinksRepo'
import { tasksRepo } from '../../../data/repositories/tasksRepo'
import { createTask } from '../../tasks/application/taskActions'
import type { NoteTaskIntent } from '../model/noteCommands'
import { emitTasksChanged } from '../../tasks/taskSync'
import { db } from '../../../data/db'
import AppearanceModal from '../components/AppearanceModal'
import ExportModal from '../components/ExportModal'
import InfoPopover from '../components/InfoPopover'
import NoteImportPanel, { type NoteImportQueueItem } from '../components/NoteImportPanel'
import NoteBrowser, { type NoteSortOption } from '../components/NoteBrowser'
import NoteEditor from '../components/NoteEditor'
import NoteSidebar, { type NoteSystemCollection } from '../components/NoteSidebar'
import { countCharactersInMarkdown, countWordsInMarkdown } from '../model/noteStats'
import { MAX_NOTE_IMPORT_FILES, MAX_NOTE_IMPORT_FILE_SIZE, describeNoteImportError, getNoteImportFormat, parseNoteImportFile } from '../model/noteImport'
import { noteExportMarkdown } from '../model/richTextCodec'
import { exportNoteAsPdf } from '../model/notePdfExport'
import { getNoteListText } from '../model/noteListText'
import { useI18n } from '../../../shared/i18n/useI18n'
import { onPrepareAppUpdate } from '../../../shared/runtime/updateLifecycle'
import { usePremiumGate } from '../../premium/PremiumProvider'
import BrandLoader from '../../../shared/ui/loading/BrandLoader'
import Dialog from '../../../shared/ui/Dialog'
import { useToast } from '../../../shared/ui/toast/toast'
import { createId } from '../../../shared/utils/ids'
import { useVisibleInterval } from '../../../shared/hooks/usePageActivity'
import { recoveryDraft, unsavedNoteEdits } from '../model/unsavedNoteEdits'
import { useOpenRequest } from '../../../shared/navigation/openRequest'
import '../notes.css'
import Doodle from '../../../shared/ui/Doodle'
import { rememberCurrentUserRecentCommandTarget } from '../../../shared/ui/recentCommandTargets'
import { buildTaskRouteFromNote, readReturnPath } from '../../../shared/navigation/returnPath'

const DEFAULT_APPEARANCE: NoteAppearanceSettings = {
  id: 'note_appearance',
  createdAt: 0,
  updatedAt: 0,
  theme: 'paper',
  font: 'uiSans',
  fontSize: 16,
  lineHeight: 1.5,
  contentWidth: 60,
  focusMode: false,
  paperBg: 'beige',
  zoom: 100,
}

const DEFAULT_TAGS: Array<Pick<NoteTag, 'name' | 'icon' | 'pinned' | 'sortOrder'> & { parentName?: string }> = [
  { name: 'Projects', icon: 'folder', pinned: true, sortOrder: 1 },
  { name: 'Research', icon: 'microscope', pinned: false, sortOrder: 2 },
  { name: 'Personal', icon: 'user', pinned: false, sortOrder: 3 },
  { name: 'Reading Notes', icon: 'book-open', pinned: false, sortOrder: 4 },
  { name: 'Ideas', icon: 'lightbulb', pinned: false, sortOrder: 5 },
]

type DisplayedNote = Pick<NoteItem, 'title' | 'contentMd' | 'contentJson'>
type EditorPatch = NoteDraft & DisplayedNote
type EditorSave = {
  id: string
  patch: EditorPatch & { linkedBase: NonNullable<NoteDraft['linkedBase']> }
  at: number
  backedUp: boolean
}

type NotePanel = 'info' | 'appearance' | 'import' | 'export' | null
type NoteTaskDraft = { noteId: string; title: string; projectId: string; intent: NoteTaskIntent; waitingOn: string; reminderLocal: string }

type NoteScope = { collection: NoteSystemCollection; tagId: string | null; search: string }
type NoteHistory = NoteScope & { trashNoteId: string | null; pane: 'list' | 'editor' }
const allNotesScope: NoteScope = { collection: 'notes', tagId: null, search: '' }
const scopeKey = (scope: NoteScope) => scope.tagId ? `tag:${scope.tagId}` : scope.collection
const IMPORTED_TAG_NAME = 'Imported'

const slugifyHeading = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\s-]/gu, '')
    .replace(/\s+/g, '-')

const countMatches = (content: string, pattern: RegExp) => (content.match(pattern) ?? []).length

const HEADING_RE = /^(#{1,3})\s+(.+)$/

const buildNoteStats = (contentMd: string) => {
  const content = typeof contentMd === 'string' ? contentMd : ''
  const paragraphs = content.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean)
  const headings = content
    .split('\n')
    .map((line) => line.match(HEADING_RE))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .map((match) => ({
      level: Math.min(3, match[1].length) as 1 | 2 | 3,
      text: match[2].trim(),
      id: slugifyHeading(match[2]),
    }))

  return {
    wordCount: countWordsInMarkdown(content),
    charCount: countCharactersInMarkdown(content),
    paragraphCount: paragraphs.length,
    imageCount: countMatches(content, /!\[[^\]]*\]\([^)]+\)/g),
    fileCount: countMatches(content, /\battachment:\b/gi),
    headings,
  }
}

const dateKey = (value: number) => {
  const date = new Date(value)
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

const sortNotes = (notes: NoteItem[], sortBy: NoteSortOption, previews: Map<string, { title: string }>) => {
  const next = [...notes]
  next.sort((left, right) => {
    if (sortBy === 'created') return right.createdAt - left.createdAt
    if (sortBy === 'title') return (previews.get(left.id)?.title ?? '').localeCompare(previews.get(right.id)?.title ?? '')
    return right.updatedAt - left.updatedAt
  })
  return next
}

const recomputeTagCounts = (tags: NoteTag[], activeNotes: NoteItem[]) => {
  const counts = new Map<string, number>()
  for (const note of activeNotes) {
    for (const tagName of note.tags) {
      counts.set(tagName, (counts.get(tagName) ?? 0) + 1)
    }
  }
  return tags.map((tag) => ({ ...tag, noteCount: counts.get(tag.name) ?? 0 }))
}

const containsTagName = (tags: string[], name: string) => tags.some((tag) => tag.toLowerCase() === name.toLowerCase())
const buildNoteTextForStats = (contentMd: string) => contentMd

type NotePageProps = {
  requestedKey?: string
  onSaving?: (busy: boolean) => void
}

export default function NotePage({ requestedKey, onSaving }: NotePageProps) {
  const { t, language } = useI18n()
  const toast = useToast()
  const location = useLocation()
  const imageSaveRef = useRef<Promise<boolean> | null>(null)
  const holdingEditor = useRef(false)
  const pendingInput = useRef(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const navigationRef = useRef(0)
  const externalNavigation = useRef(false)
  useEffect(() => {
    externalNavigation.current = !!requestedKey
    if (externalNavigation.current) navigationRef.current++
  }, [requestedKey])
  const navigate = useNavigate()
  const [, setSearchParams] = useSearchParams()
  const returnPath = readReturnPath(location.search)
  const { canUse, openUpgradeModal } = usePremiumGate()
  const isLoggedIn = useIsLoggedIn()
  const syncStatus = useSyncStatus()
  const [notes, setNotes] = useState<NoteItem[]>([])
  const [trash, setTrash] = useState<NoteItem[]>([])
  const [tags, setTags] = useState<NoteTag[]>([])
  const [projectTagLabels, setProjectTagLabels] = useState<Map<string, string>>(new Map())
  const [linkedTaskTitles, setLinkedTaskTitles] = useState<Map<string, string>>(new Map())
  const taskSourceRef = useRef<string | null>(null)
  const [taskDraft, setTaskDraft] = useState<NoteTaskDraft | null>(null)
  const [taskProjectOptions, setTaskProjectOptions] = useState<ProjectItem[]>([])
  const [isCreatingTask, setIsCreatingTask] = useState(false)
  const [appearance, setAppearance] = useState<NoteAppearanceSettings>(DEFAULT_APPEARANCE)
  const history: NoteHistory | undefined = location.state?.noteBrowser
  // Router transitions may commit after the next keystroke. Keep the field
  // and the rows in sync until navigation supplies the new history entry.
  const [pendingSearch, setPendingSearch] = useState<{ key: string; value: string } | null>(null)
  const scope = useMemo(() => {
    const saved = history ?? allNotesScope
    return pendingSearch?.key === location.key ? { ...saved, search: pendingSearch.value } : saved
  }, [history, location.key, pendingSearch])
  const { collection: activeCollection, tagId: activeTagId, search } = scope
  const urlNoteId = new URLSearchParams(location.search).get('note')
  const selectedNoteId = activeCollection === 'trash' ? history?.trashNoteId ?? null : urlNoteId
  const rememberedScopes = useRef(new Map<string, { id: string | null; search: string }>())
  const [focusMatch, setFocusMatch] = useState<{id:string; query:string} | null>(null)
  const beforeFind = useRef<{ id: string | null; top: number; scope: string } | null>(null)
  const mobileReading = useRef<{ id: string; top: number } | null>(null)
  const restoreReading = useRef<{ id: string; top: number | null; focus: boolean } | null>(null)
  // A freshly created note takes focus so typing starts right away.
  const copyFocus = useRef<CopyFocus | null>(null)
  const [focusNoteId, setFocusNoteId] = useState<string | null>(null)
  const [sortBy, setSortBy] = useState<NoteSortOption>('edited')
  const [collectionsHidden, setCollectionsHidden] = useState(false)
  const [openPanel, setOpenPanel] = useState<NotePanel>(null)
  const [importItems, setImportItems] = useState<NoteImportQueueItem[]>([])
  const [isImporting, setIsImporting] = useState(false)
  const [isExportingPdf, setIsExportingPdf] = useState(false)
  const [importNotice, setImportNotice] = useState<string | null>(null)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [mobilePane, setMobilePane] = useState<'collections' | 'list' | 'editor'>('editor')
  const [isInitialLoading, setIsInitialLoading] = useState(true)
  const [isEditorReady, setIsEditorReady] = useState(false)
  const [todayKey, setTodayKey] = useState(() => dateKey(Date.now()))
  const [isAppDark, setIsAppDark] = useState(() => document.documentElement.classList.contains('dark'))
  const collectionLabelMap: Record<NoteSystemCollection, string> = {
    notes: t('modules.note.collection.all'),
    today: t('modules.note.collection.today'),
    untagged: t('modules.note.collection.untagged'),
    trash: t('modules.note.collection.trash'),
  }
  const [failedSaves, setFailedSaves] = useState<Pick<EditorSave, 'id' | 'backedUp'>[]>([])
  const [replayFailed, setReplayFailed] = useState(false)
  const [recoveredIds, setRecoveredIds] = useState<string[]>([])
  const [recoveryBusy, setRecoveryBusy] = useState<'retry' | 'open' | null>(null)
  const pendingSaveRef = useRef<EditorSave | null>(null)
  const localDrafts = useRef(new Map<string, EditorSave>())
  const flushEditorRef = useRef<(() => void) | null>(null)
  const saveTimerRef = useRef<number | null>(null)
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve())
  const latestSaveAtRef = useRef(new Map<string, number>())
  const pageHidingRef = useRef(false)
  const sidebarScrollRef = useRef<HTMLDivElement | null>(null)
  const browserScrollRef = useRef<HTMLDivElement | null>(null)
  const editorSurfaceRef = useRef<HTMLDivElement | null>(null)
  const panelFindControl = useRef<HTMLElement | null>(null)
  const panelSelectionRef = useRef<{ range: Range; backward: boolean } | null>(null)
  const closeNotePanel = useCallback(() => {
    setOpenPanel(null)
    const editable = editorSurfaceRef.current?.querySelector<HTMLElement>('.ProseMirror')
    const snapshot = panelSelectionRef.current
    const findControl = panelFindControl.current
    window.requestAnimationFrame(() => {
      if (!editable?.isConnected) return
      if (findControl?.isConnected && !findControl.matches(':disabled')) {
        findControl.focus({ preventScroll: true })
        return
      }
      editable.focus({ preventScroll: true })
      const range = snapshot?.range
      if (range && editable.contains(range.commonAncestorContainer)) {
        const selection = window.getSelection()
        if (snapshot?.backward) selection?.setBaseAndExtent(range.endContainer, range.endOffset, range.startContainer, range.startOffset)
        else { selection?.removeAllRanges(); selection?.addRange(range) }
      }
    })
  }, [])
  useEffect(() => {
    panelSelectionRef.current = null
    const remember = () => {
      const editable = editorSurfaceRef.current?.querySelector('.ProseMirror')
      // Ignore the transient collapsed range produced when a panel takes focus.
      if (document.activeElement !== editable) return
      const selection = window.getSelection()
      if (selection?.rangeCount && editable?.contains(selection.getRangeAt(0).commonAncestorContainer)) {
        const range = selection.getRangeAt(0).cloneRange()
        panelSelectionRef.current = { range, backward: !range.collapsed && selection.anchorNode === range.endContainer && selection.anchorOffset === range.endOffset }
      }
    }
    // A pointer can reach the trigger before the queued selectionchange.
    const beforePanel = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-note-panel-trigger], .note-editor__file-toggle')) remember()
    }
    document.addEventListener('pointerdown', beforePanel, true)
    document.addEventListener('selectionchange', remember)
    return () => {
      document.removeEventListener('pointerdown', beforePanel, true)
      document.removeEventListener('selectionchange', remember)
    }
  }, [selectedNoteId])
  // Guards default-tag creation against racing with the first sync pull.
  // When the user is logged in we must wait for the first sync cycle to
  // complete before deciding to seed defaults — otherwise local tags created
  // here get a new random ID while the server already has tags with different
  // IDs, producing duplicates after the pull lands.
  const isLoggedInRef = useRef(isLoggedIn)
  const hasSyncedOnceRef = useRef(false)
  const prevSyncStatusRef = useRef<string | null>(null)
  const writeNoteUrl = useCallback((
    id: string | null,
    nextScope: NoteScope = scope,
    replace = false,
    pane: 'list' | 'editor' = 'editor',
  ) => {
    const next: NoteHistory = {
      collection: nextScope.collection,
      tagId: nextScope.tagId,
      search: nextScope.search,
      trashNoteId: nextScope.collection === 'trash' ? id : null,
      pane,
    }
    const nextId = next.collection === 'trash' ? null : id
    if (history && urlNoteId === nextId && history.collection === next.collection &&
      history.tagId === next.tagId && history.search === next.search &&
      history.trashNoteId === next.trashNoteId && history.pane === pane) return
    const params = new URLSearchParams(location.search)
    if (nextId) params.set('note', nextId)
    else params.delete('note')
    setSearchParams(params, { replace, state: { ...location.state, noteBrowser: next }, preventScrollReset: true })
  }, [history, location.search, location.state, scope, setSearchParams, urlNoteId])

  useEffect(() => {
    setMobilePane(history?.pane ?? 'editor')
    // Back from a fullscreen result can lead to a list with no open note.
    if (!selectedNoteId || history?.pane === 'list') setIsFullscreen(false)
  }, [location.key, history?.pane, selectedNoteId])

  useEffect(() => {
    const key = scopeKey(scope)
    // Clearing a search should be able to return to the last open note in this collection.
    const id = selectedNoteId ?? rememberedScopes.current.get(key)?.id ?? null
    rememberedScopes.current.set(key, { id, search })
  }, [scope, search, selectedNoteId])

  useEffect(() => {
    isLoggedInRef.current = isLoggedIn
  }, [isLoggedIn])

  const viewing = useRef<string | null>(null)
  const notifyRecoveredCopy = useRef<(id: string, open?: boolean) => void>(() => {})
  useEffect(() => {
    viewing.current = selectedNoteId
    notifyRecoveredCopy.current = (id, open) => {
      if (!mounted.current || externalNavigation.current) {
        toast.push({
          variant: 'info', message: t('tasks.notes.savedCopy'), replaceKey: 'note-copy-' + id,
          actionLabel: t('settings.data.sync.conflicts.openCopy'), onAction: () => navigate(buildNoteDetailRoute(id)),
        })
        return
      }
      if (!open) {
        setRecoveredIds(ids => ids.includes(id) ? ids : [...ids, id])
        return
      }
      writeNoteUrl(id, allNotesScope, true)
      toast.push({ variant: 'info', message: t('tasks.notes.savedCopy'), replaceKey: 'note-copy-' + id })
    }
    return () => { viewing.current = null }
  }, [selectedNoteId, toast, t, writeNoteUrl, navigate])
  const activeRefresh = useRef<symbol | null>(null)
  const refresh = useCallback(async () => {
    const request = Symbol()
    activeRefresh.current = request
    try {
      // Replay local recovery copies before reading the visible note list.
      let failed = false
      const unsavedEdits = unsavedNoteEdits.list()
      if (unsavedEdits.length > 0) {
        const localNotes = await notesRepo.list()
        for (const unsaved of unsavedEdits) {
          try {
            // An ordinary sync refresh can run while this page is still
            // typing or saving. Only another session's edits need replay.
            if (localDrafts.current.has(unsaved.id)) continue
            const target = localNotes.find((note) => note.id === unsaved.id)
            if (!target && !unsaved.patch.linkedBase) continue
            const draft = target ? recoveryDraft(unsaved, target) : unsaved.patch
            const restored = await notesRepo.update(unsaved.id, draft)
            if (!restored) {
              // A missing target or a changed copy cannot be acknowledged.
              failed = true
            } else {
              unsavedNoteEdits.acknowledge(unsaved)
              if (restored.id !== unsaved.id) notifyRecoveredCopy.current(restored.id)
            }
          } catch (error) {
            failed = true
            console.error(`[notes] recovery failed for ${unsaved.id}; local copy retained`, error)
          }
        }
      }
      const [activeNotes, trashedNotes, storedTags, storedAppearance, projects, taskNoteLinks, tasks] = await Promise.all([
        notesRepo.list(),
        notesRepo.listTrash(),
        noteTagsRepo.list(),
        noteAppearanceRepo.get(),
        projectsRepo.list(),
        db.taskNoteLinks.toArray(),
        tasksRepo.list(),
      ])
      if (activeRefresh.current !== request) return
      const taskTitleById = new Map(tasks.map((task) => [task.id, task.title] as const))
      setLinkedTaskTitles(
        new Map(
          taskNoteLinks
            .map((link) => [link.noteId, taskTitleById.get(link.taskId)] as const)
            .filter((entry): entry is readonly [string, string] => Boolean(entry[1])),
        ),
      )

      let resolvedTags: NoteTag[] = storedTags

      if (storedTags.length === 0) {
        // For logged-in users, wait for the first sync cycle to complete before
        // seeding defaults. If we create tags now with fresh random IDs, they
        // will duplicate any tags the server already holds (different IDs, same
        // names). The sync-completion effect below re-fires refresh once the
        // cycle finishes and hasSyncedOnceRef is set to true.
        if (isLoggedInRef.current && !hasSyncedOnceRef.current) {
          resolvedTags = []
        } else {
          const createdTags: NoteTag[] = []
          const byName = new Map<string, NoteTag>()
          for (const tag of DEFAULT_TAGS) {
            const created = await noteTagsRepo.create({
              name: tag.name,
              icon: tag.icon,
              pinned: tag.pinned,
              parentId: tag.parentName ? byName.get(tag.parentName)?.id ?? null : null,
              sortOrder: tag.sortOrder,
            })
            createdTags.push(created)
            byName.set(created.name, created)
          }
          resolvedTags = createdTags
        }
      } else {
        const shouldRelinkDefaults = storedTags.every((tag) => DEFAULT_TAGS.some((seed) => seed.name === tag.name)) && storedTags.every((tag) => !tag.parentId)
        if (shouldRelinkDefaults) {
          const nextTags = [...storedTags]
          const byName = new Map(nextTags.map((tag) => [tag.name, tag]))
          for (const seed of DEFAULT_TAGS) {
            const current = byName.get(seed.name)
            if (!current) continue
            const desiredParentId = seed.parentName ? byName.get(seed.parentName)?.id ?? null : null
            if (current.parentId !== desiredParentId) {
              const updated = await noteTagsRepo.update(current.id, { parentId: desiredParentId })
              if (updated) byName.set(updated.name, updated)
            }
          }
          resolvedTags = Array.from(byName.values()).sort((a, b) => a.sortOrder - b.sortOrder)
        } else {
          resolvedTags = storedTags
        }
      }

      if (activeRefresh.current !== request) return
      if (!storedAppearance) {
        const createdAppearance = await noteAppearanceRepo.upsert({ id: 'note_appearance' })
        if (activeRefresh.current !== request) return
        setAppearance(createdAppearance)
      } else {
        setAppearance({ ...DEFAULT_APPEARANCE, ...storedAppearance })
      }

      const visibleNotes = activeNotes.filter((note) => !note.deletedAt).map(note => {
        const draft = localDrafts.current.get(note.id)
        if (!draft) return note
        const patch: NoteDraft = { ...draft.patch }
        delete patch.linkedBase
        return { ...note, ...patch }
      })
      const trashedOnly = trashedNotes.filter((note) => Boolean(note.deletedAt))

      setTags(recomputeTagCounts(resolvedTags, visibleNotes))
      setProjectTagLabels(new Map(projects.map((project) => [`project:${project.id}`, project.title] as const)))
      setReplayFailed(failed)
      setNotes(visibleNotes)
      setTrash(trashedOnly)

    } finally {
      if (activeRefresh.current === request) {
        activeRefresh.current = null
        setIsInitialLoading(false)
      }
    }
  }, [])

  const hasUnprotectedEdit = () => Array.from(localDrafts.current.values()).some(edit => !edit.backedUp)

  const releaseEditorIfSafe = () => {
    if (!holdingEditor.current || pendingInput.current || imageSaveRef.current || hasUnprotectedEdit()) return
    holdingEditor.current = false
    onSaving?.(false)
  }

  const flushPendingSave = async (pending = pendingSaveRef.current) => {
    if (!pending) {
      // The debounce may already have handed this edit to the write queue.
      // Wait for its outcome before letting navigation replace the editor.
      await saveQueueRef.current.catch(() => undefined)
      if (hasUnprotectedEdit()) return false
      return
    }
    // Retrying an older note must not cancel the current editor's debounce.
    if (pending === pendingSaveRef.current) {
      pendingSaveRef.current = null
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
    }
    const write = saveQueueRef.current.catch(() => undefined).then(async () => {
      if (localDrafts.current.get(pending.id) !== pending) return
      const updated = await notesRepo.update(pending.id, pending.patch)
      if (!updated) throw new Error('Note no longer available')
      const copied = updated.id !== pending.id
      const original = copied ? await db.notes.get(pending.id) : null
      // Flush any keystrokes still in the editor before switching its key.
      if (copied && viewing.current === pending.id) flushEditorRef.current?.()
      const latest = localDrafts.current.get(pending.id)
      if (latest && latest !== pending) {
        // A second edit may already be queued. Advance only the snapshot we
        // actually committed, and keep writing to a recovered copy if split.
        latest.patch.linkedBase = {
          ...latest.patch.linkedBase, title: pending.patch.title, contentMd: pending.patch.contentMd,
          contentJson: pending.patch.contentJson ?? null,
          targetCopyId: copied ? updated.id : undefined,
        }
        latest.backedUp = unsavedNoteEdits.stash({ id: latest.id, at: latest.at, patch: latest.patch })
        return
      }
      if (mounted.current) {
        notifyEditorCommit({ kind: 'note', record: updated, replaces: copied ? pending.id : undefined })
        if (original && !original.deletedAt) notifyEditorCommit({ kind: 'note', record: original })
      }
      unsavedNoteEdits.acknowledge(pending)
      localDrafts.current.delete(pending.id)
      setFailedSaves(items => items.some(item => item.id === pending.id)
        ? items.filter(item => item.id !== pending.id) : items)
      // Prevent a list read started before this commit from undoing the UI.
      if (activeRefresh.current) void refresh()
      if (copied) {
        if (taskSourceRef.current === pending.id) taskSourceRef.current = updated.id
        const stillEditing = viewing.current === pending.id && !externalNavigation.current
        if (stillEditing) {
          copyFocus.current = captureCopyFocus(editorSurfaceRef.current?.querySelector('.ProseMirror'), updated.id)
        }
        // Replace the route and its rows together. Removing a peer-deleted
        // original first would make the deep-link check clear the new URL.
        startTransition(() => {
          setNotes(current => [
            updated, ...(original && !original.deletedAt ? [original] : []),
            ...current.filter(note => note.id !== updated.id && note.id !== pending.id),
          ])
          if (original?.deletedAt) setTrash(current => [original, ...current.filter(note => note.id !== original.id)])
          notifyRecoveredCopy.current(updated.id, stillEditing)
        })
        return
      }
      setNotes((current) => current.map((note) => (note.id === updated.id ? updated : note)))
      setTrash((current) => current.map((note) => (note.id === updated.id ? updated : note)))
    })
    saveQueueRef.current = write
    try {
      await write
    } catch (error) {
      console.error('[notes] save failed', error)
      if (localDrafts.current.get(pending.id) === pending) {
        if ((!mounted.current || externalNavigation.current && pending.backedUp) && !pageHidingRef.current) {
          toast.push({ variant: 'error', title: t(pending.backedUp ? 'notes.saveFailed' : 'notes.saveFailedNoBackup'), message: '' })
        }
        setFailedSaves(items => [
          ...items.filter(item => item.id !== pending.id),
          { id: pending.id, backedUp: pending.backedUp },
        ])
        // A journal backup protects reloads, but a manual retry still needs
        // the failed draft in memory. Never replace a newer pending edit.
        if (!pendingSaveRef.current) pendingSaveRef.current = pending
        if (!pending.backedUp) return false
      }
    }
    releaseEditorIfSafe()
  }

  const handleImagePaste = (inserted: Promise<boolean>) => {
    onSaving?.(true)
    let restoreEditor = false
    const saving = inserted.then(async (ok) => {
      // NoteEditor has synchronously handed the new snapshot to scheduleSave.
      if (!ok && externalNavigation.current) {
        toast.push({ variant: 'error', title: t('notes.paste.failed'), message: '' })
      } else if (!ok) setMobilePane('editor')
      if (await flushPendingSaveRef.current() === false) {
        restoreEditor = true
        setMobilePane('editor')
        return false
      }
      return saveQueueRef.current.then(() => ok, () => false)
    }).finally(() => {
      if (imageSaveRef.current === saving) {
        imageSaveRef.current = null
        holdingEditor.current = true
        // History can change before React observes the requested route. Hold
        // the editor through the redirect and until a retry actually succeeds.
        if (restoreEditor) navigate(location, { replace: true, state: location.state })
        else releaseEditorIfSafe()
      }
    })
    imageSaveRef.current = saving
  }

  const prepareNoteChange = async () => {
    const request = ++navigationRef.current
    do {
      if (imageSaveRef.current && !await imageSaveRef.current) return false
      flushEditorRef.current?.()
      if (await flushPendingSave() === false || hasUnprotectedEdit()) return false
    } while (imageSaveRef.current)
    return !pendingInput.current && request === navigationRef.current
  }

  useSyncDataRefresh(refresh, ['notes', 'noteTags', 'noteAppearance'])

  useEffect(() => {
    if (isInitialLoading) return
    const source = activeCollection === 'trash' ? trash : notes
    if (selectedNoteId && !source.some((note) => note?.id === selectedNoteId)) {
      // A deep link can arrive before a signed-in user's first sync pull.
      if (isLoggedIn && !hasSyncedOnceRef.current) return
      writeNoteUrl(null, scope, true, history?.pane ?? 'list')
    } else if (!history && !selectedNoteId && notes[0]) {
      writeNoteUrl(notes[0].id, allNotesScope, true)
    }
  }, [activeCollection, history, isInitialLoading, isLoggedIn, notes, scope, selectedNoteId, trash, writeNoteUrl])

  // The command palette also navigates to the public detail URL, outside any list filter.
  useOpenRequest('note', !isInitialLoading, (id) => {
    if (!notes.some((note) => note.id === id)) return
    setMobilePane('editor')
    const current = editorSurfaceRef.current?.querySelector<HTMLElement>('.ProseMirror')
    if (current && id === selectedNoteId) {
      // Re-selecting an open document must not trigger the new-note autofocus at its end.
      window.requestAnimationFrame(() => restoreEditorFocus(current))
    } else {
      setFocusNoteId(id)
    }
  })

  // A reload or quit inside the save debounce would drop the last edits. While the page
  // is hiding, saves skip the debounce; the editor hands over its own pending keystrokes
  // on the same events, in whichever order the listeners run.
  const flushPendingSaveRef = useRef(flushPendingSave)
  flushPendingSaveRef.current = flushPendingSave
  useEffect(() => {
    if (!requestedKey || !holdingEditor.current || imageSaveRef.current) return
    flushEditorRef.current?.()
    void flushPendingSaveRef.current().then(saved => {
      if (saved === false) navigate(location, { replace: true, state: location.state })
    })
  }, [requestedKey, location, navigate])
  useEffect(() => onPrepareAppUpdate(async () => {
    if (imageSaveRef.current && !await imageSaveRef.current) throw new Error('Note image paste incomplete')
    // Editor listeners flush synchronously before the queued repository save is awaited.
    await Promise.resolve()
    if (await flushPendingSaveRef.current() === false) throw new Error('Unsaved note')
    await saveQueueRef.current
  }), [])
  useEffect(() => {
    const onHide = () => {
      pageHidingRef.current = true
      void flushPendingSaveRef.current()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onHide()
      else pageHidingRef.current = false
    }
    const onShow = () => {
      pageHidingRef.current = false
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onHide)
    window.addEventListener('pageshow', onShow)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onHide)
      window.removeEventListener('pageshow', onShow)
    }
  }, [])

  // Re-run refresh once the first sync cycle finishes ('syncing' → 'idle').
  // At that point hasSyncedOnceRef is true, so refresh will create defaults
  // only if the server confirmed there are none.
  useEffect(() => {
    const prev = prevSyncStatusRef.current
    const current = syncStatus?.status ?? null
    prevSyncStatusRef.current = current
    if (prev === 'syncing' && current === 'idle') {
      hasSyncedOnceRef.current = true
      void refresh()
    }
  }, [syncStatus?.status, refresh])

  useEffect(() => {
    const bootTimer = window.setTimeout(() => {
      void refresh()
    }, 0)
    return () => {
      window.clearTimeout(bootTimer)
      void flushPendingSaveRef.current()
    }
  }, [refresh])

  useVisibleInterval(() => {
    setTodayKey(dateKey(Date.now()))
  }, 60000, { runOnVisible: true })

  useEffect(() => {
    const root = document.documentElement
    const sync = () => setIsAppDark(root.classList.contains('dark') || root.dataset.theme === 'dark')
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(root, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    return () => observer.disconnect()
  }, [])

  const tagNameById = useMemo(() => new Map(tags.map((tag) => [tag.id, tag.name])), [tags])
  const readListText = useMemo(() => {
    const cache = new WeakMap<NoteItem, ReturnType<typeof getNoteListText>>()
    return (note: NoteItem) => {
      let data = cache.get(note)
      if (!data) {
        data = getNoteListText(note, language)
        cache.set(note, data)
      }
      return data
    }
  }, [language])
  const previews = useMemo(() => {
    const result = new Map<string, { title: string; excerpt: string; text: string; searchable: string }>()
    for (const note of [...notes, ...trash]) {
      if (!note) continue
      const { title, excerpt, text } = readListText(note)
      const labels = note.tags.map((tag) => projectTagLabels.get(tag) ?? tag)
      result.set(note.id, { title, excerpt, text, searchable: [title, text, ...note.tags, ...labels].join('\n').toLowerCase() })
    }
    return result
  }, [notes, trash, projectTagLabels, readListText])

  const notesInScope = useCallback((collection: NoteSystemCollection, tagId: string | null) => {
    const source = collection === 'trash' ? trash : notes
    return source.filter((note) => note &&
      (collection !== 'today' || dateKey(note.updatedAt) === todayKey) &&
      (collection !== 'untagged' || note.tags.length === 0) &&
      (!tagId || note.tags.includes(tagNameById.get(tagId) ?? '')))
  }, [notes, trash, tagNameById, todayKey])
  const activeTagName = activeTagId ? tagNameById.get(activeTagId) : undefined
  const collectionLabel = activeTagName ? (projectTagLabels.get(activeTagName) ?? activeTagName) : collectionLabelMap[activeCollection]
  const collectionNotes = useMemo(() => sortNotes(notesInScope(activeCollection, activeTagId), sortBy, previews),
    [activeCollection, activeTagId, notesInScope, previews, sortBy])
  const searchNotes = useCallback((candidates: NoteItem[], term: string) => {
    const query = term.trim().toLowerCase()
    return query ? candidates.filter((note) => previews.get(note.id)?.searchable.includes(query)) : candidates
  }, [previews])
  const filteredNotes = useMemo(() => searchNotes(collectionNotes, search), [collectionNotes, search, searchNotes])
  const activeNote = useMemo(() => collectionNotes.find((note) => note.id === selectedNoteId) ?? null,
    [collectionNotes, selectedNoteId])
  const activeNoteId = activeNote?.id ?? null

  useEffect(() => {
    if (activeNoteId) rememberCurrentUserRecentCommandTarget({ kind: 'note', id: activeNoteId })
  }, [activeNoteId])
  const activeNoteValue = useMemo(() => activeNote
    ? {
        title: activeNote.title,
        contentMd: activeNote.contentMd,
        contentJson: activeNote.contentJson ?? null,
        crdtState: activeNote.crdtState,
        editorMode: activeNote.editorMode,
        tags: activeNote.tags,
      }
    : { title: '', contentMd: '', contentJson: null, editorMode: 'document' as const, tags: [] }, [activeNote])
  const activeNoteForInfo = useMemo(() => {
    if (!activeNote || openPanel !== 'info') return activeNote
    const title = activeNote.title.trim().toLowerCase()
    if (!title) return { ...activeNote, backlinks: [] }
    return {
      ...activeNote,
      backlinks: notes
        .filter((candidate) => candidate.id !== activeNote.id && candidate.contentMd.toLowerCase().includes(title))
        .map((candidate) => ({ noteId: candidate.id, noteTitle: candidate.title.trim() || t('notes.trash.untitled') })),
    }
  }, [activeNote, notes, openPanel, t])

  const noteCounts = useMemo(
    () => {
      let today = 0
      let untagged = 0
      for (const note of notes.filter(Boolean)) {
        if (dateKey(note.updatedAt) === todayKey) today++
        if (note.tags.length === 0) untagged++
      }
      return { all: notes.filter(Boolean).length, today, untagged, trash: trash.filter(Boolean).length }
    },
    [todayKey, notes, trash],
  )
  const tagsWithCounts = useMemo(() => recomputeTagCounts(tags, notes.filter(Boolean)), [tags, notes])

  const effectiveTheme: 'paper' | 'graphite' = appearance.theme === 'graphite' || isAppDark ? 'graphite' : 'paper'

  useEffect(() => {
    setIsEditorReady(false)
    if (!activeNote?.id) return
    const timer = window.setTimeout(() => {
      setIsEditorReady(true)
    }, 32)
    return () => window.clearTimeout(timer)
  }, [activeNote?.id])

  const scheduleSave = (id: string, value: EditorPatch, displayed: DisplayedNote) => {
    const copyId = createId()
    const base = localDrafts.current.get(id)?.patch.linkedBase ?? { ...displayed, draftId: copyId }
    const patch = { ...value, linkedBase: { ...base, copyId } }
    const at = Math.max(Date.now(), (latestSaveAtRef.current.get(id) ?? 0) + 1)
    latestSaveAtRef.current.set(id, at)
    // Keep the latest edit synchronously, including when the browser closes before the debounce fires.
    const backedUp = unsavedNoteEdits.stash({ id, patch, at })
    if (pendingSaveRef.current && pendingSaveRef.current.id !== id) void flushPendingSave()
    pendingSaveRef.current = { id, patch, at, backedUp }
    localDrafts.current.set(id, pendingSaveRef.current)
    pendingInput.current = false
    releaseEditorIfSafe()
    if (pageHidingRef.current) {
      void flushPendingSave()
      return
    }
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      void flushPendingSave()
    }, 280)
  }

  const handleCreate = async () => {
    if (activeCollection === 'trash') return
    if (!await prepareNoteChange()) return
    // Reuse a blank note instead of stacking up empty "untitled" cards.
    const blank = notes.find(
      (note) =>
        (activeCollection !== 'today' || dateKey(note.updatedAt) === todayKey) &&
        !note.title.trim() &&
        !note.contentMd.trim() &&
        (activeTagName ? note.tags.includes(activeTagName) : note.tags.length === 0) &&
        // The open note may hold keystrokes the editor hasn't handed over yet.
        (note.id !== selectedNoteId || (!editorSurfaceRef.current?.textContent?.trim() &&
          !editorSurfaceRef.current?.querySelector('.ProseMirror img'))),
    )
    if (blank) {
      writeNoteUrl(blank.id, { ...scope, search: '' })
      setMobilePane('editor')
      setFocusNoteId(blank.id)
      return
    }
    if (!canUse('notes.max-count', { noteCount: notes.length + 1 }).allowed) {
      openUpgradeModal('limit-reached', 'notes.max-count')
      return
    }
    const created = await notesRepo.create(activeTagName ? { tags: [activeTagName] } : undefined)
    // An older list read can finish after create() and close the editor.
    // Supersede it with a fresh read so we also keep unrelated remote changes.
    if (activeRefresh.current) void refresh()
    setNotes((current) => [created, ...current.filter(note => note.id !== created.id)])
    writeNoteUrl(created.id, { ...scope, search: '' })
    setMobilePane('editor')
    setFocusNoteId(created.id)
  }

  const openTaskDraft = (suggestedTitle: string, intent: NoteTaskIntent = 'task') => {
    if (!activeNote || activeCollection === 'trash') return
    const projectId = activeNote.tags.find((tag) => tag.startsWith('project:'))?.slice('project:'.length) ?? ''
    taskSourceRef.current = activeNote.id
    setTaskDraft({ noteId: activeNote.id, title: suggestedTitle, projectId, intent, waitingOn: '', reminderLocal: '' })
    void projectsRepo.list()
      .then((items) => setTaskProjectOptions(items.filter((item) => item.status !== 'archived')))
      .catch(() => setTaskProjectOptions([]))
  }

  const handleCreateTaskFromNote = async () => {
    const draft = taskDraft
    if (!draft?.title.trim() || isCreatingTask) return
    if (draft.intent === 'waiting' && !draft.waitingOn.trim()) return
    const reminderAt = draft.intent === 'reminder' ? new Date(draft.reminderLocal).getTime() : undefined
    if (draft.intent === 'reminder' && (!Number.isFinite(reminderAt) || reminderAt! <= Date.now())) return
    setIsCreatingTask(true)
    try {
      if (!await prepareNoteChange()) return
      // A conflict can redirect an already open dialog while it is saving.
      if (localDrafts.current.has(draft.noteId)) return
      const sourceId = taskSourceRef.current ?? draft.noteId
      const created = await createTask({
        title: draft.title.trim(),
        projectId: draft.projectId || undefined,
        ...(draft.intent === 'waiting' ? { status: 'waiting' as const, waitingOn: draft.waitingOn.trim() } : {}),
        ...(draft.intent === 'reminder' ? { reminderAt } : {}),
      })
      try {
        await taskNoteLinksRepo.linkExistingNote(created.id, sourceId)
      } catch {
        toast.push({ variant: 'error', title: t('notes.taskLinkFailed'), message: '' })
      }
      emitTasksChanged('notes:create-linked-task')
      setTaskDraft(null)
      navigate(buildTaskRouteFromNote(created.id, sourceId, returnPath))
    } catch {
      toast.push({ variant: 'error', title: t('notes.taskCreateFailed'), message: '' })
    } finally {
      setIsCreatingTask(false)
    }
  }

  const handleTogglePinNote = async (id: string) => {
    const target = notes.find((note) => note.id === id)
    if (!target) return
    const updated = await notesRepo.update(id, { pinned: !target.pinned })
    if (!updated) return
    setNotes((current) => current.map((note) => (note.id === id ? { ...note, pinned: updated.pinned } : note)))
  }

  const handleTrashNote = async (id: string) => {
    if (!await prepareNoteChange()) return
    const removed = await notesRepo.softDelete(id)
    if (!removed) return
    setNotes((current) => current.filter((note) => note.id !== id))
    setTrash((current) => [removed, ...current])
    if (selectedNoteId === id) writeNoteUrl(null, scope, true, 'list')
  }

  const handleDeletePermanently = async (id: string) => {
    const note = trash.find((candidate) => candidate.id === id)
    if (!note || !window.confirm(t('notes.trash.deleteConfirm', {
      title: previews.get(id)?.title || t('notes.trash.untitled'),
    }))) return
    await notesRepo.hardDelete(id)
    setTrash((current) => current.filter((item) => item.id !== id))
    if (selectedNoteId === id) writeNoteUrl(null, scope, true, 'list')
  }

  const handleRestoreNote = async (id: string) => {
    await flushPendingSave()
    const restored = await notesRepo.restore(id)
    if (!restored) return
    setTrash((current) => current.filter((note) => note.id !== id))
    setNotes((current) => [restored, ...current.filter((note) => note.id !== id)])
    if (selectedNoteId === id) writeNoteUrl(null, scope, true, 'list')
  }

  const handleUpdateNote = (next: {
    crdtState?: string
    title: string
    contentMd: string
    contentJson?: Record<string, unknown> | null
    editorMode: 'document'
    tags: string[]
  }, displayed?: DisplayedNote) => {
    // Only a mounted, live note may write. Empty searches and trash previews never create records.
    if (!activeNote || activeCollection === 'trash') return
    const statsSource = buildNoteTextForStats(next.contentMd)
    const stats = buildNoteStats(statsSource)
    const nextTitle = next.title.trim()
    const patch: EditorPatch = {
      title: nextTitle,
      contentMd: next.contentMd,
      contentJson: next.contentJson ?? null,
      crdtState: next.crdtState,
      editorMode: next.editorMode,
      // Tag operations own this field; an editor flush must not restore older tags.
      excerpt: getNoteListText({ title: nextTitle, contentMd: next.contentMd, excerpt: '' }, language).excerpt,
      wordCount: stats.wordCount,
      charCount: stats.charCount,
      paragraphCount: stats.paragraphCount,
      imageCount: stats.imageCount,
      fileCount: stats.fileCount,
      headings: stats.headings,
    }
    setNotes((current) => current.map((note) => note.id === activeNote.id ? { ...note, ...patch } : note))
    scheduleSave(activeNote.id, patch, displayed ?? {
      title: activeNote.title, contentMd: activeNote.contentMd, contentJson: activeNote.contentJson ?? null,
    })
  }

  const handleNavigateToHeading = (headingId: string, headingText: string, index: number) => {
    const surface = editorSurfaceRef.current
    if (!surface) return
    const headings = Array.from(surface.querySelectorAll('h1, h2, h3')) as HTMLElement[]
    // Repeated titles and headings without an HTML id still have a stable document order.
    const atIndex = headings[index]
    const matchesText = (heading: HTMLElement) => (heading.textContent ?? '').trim() === headingText.trim()
    const target = atIndex && matchesText(atIndex) ? atIndex :
      headings.find(matchesText) ??
      headings.find(heading => headingId && (heading.id === headingId || slugifyHeading(heading.textContent ?? '') === headingId)) ??
      atIndex
    if (!target) return
    const reduced = document.documentElement.dataset.motion === 'reduce' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' })
  }

  const handleTogglePinTag = async (tagId: string) => {
    const target = tags.find((tag) => tag.id === tagId)
    if (!target) return
    const updated = await noteTagsRepo.update(tagId, { pinned: !target.pinned })
    if (!updated) return
    setTags((current) => current.map((tag) => (tag.id === tagId ? updated : tag)))
  }

  const handleCreateTag = async (name: string, parentId?: string | null) => {
    const cleanName = name.trim()
    if (!cleanName) return
    if (tags.some((tag) => tag.name.toLowerCase() === cleanName.toLowerCase())) return
    const nextSortOrder = tags.reduce((max, tag) => Math.max(max, tag.sortOrder), 0) + 1
    const created = await noteTagsRepo.create({
      name: cleanName,
      icon: undefined,
      pinned: false,
      parentId: parentId ?? null,
      sortOrder: nextSortOrder,
    })
    setTags((current) => recomputeTagCounts([...current, created], notes))
  }

  const handleRenameTag = async (tagId: string, nextName: string) => {
    const cleanName = nextName.trim()
    if (!cleanName) return
    const target = tags.find((tag) => tag.id === tagId)
    if (!target) return
    if (tags.some((tag) => tag.id !== tagId && tag.name.toLowerCase() === cleanName.toLowerCase())) return
    const updated = await noteTagsRepo.update(tagId, { name: cleanName })
    if (!updated) return
    const changedNotes = notes.filter((note) => note.tags.includes(target.name))
    if (changedNotes.length > 0) {
      const updates = changedNotes.map((note) => {
        const nextTags = note.tags.map((name) => (name === target.name ? cleanName : name))
        return { id: note.id, nextTags }
      })
      await Promise.all(updates.map((entry) => notesRepo.update(entry.id, { tags: entry.nextTags })))
      setNotes((current) =>
        current.map((note) => {
          const match = updates.find((entry) => entry.id === note.id)
          return match ? { ...note, tags: match.nextTags } : note
        }),
      )
    }
    setTags((current) => recomputeTagCounts(current.map((tag) => (tag.id === tagId ? updated : tag)), notes))
  }

  const handleDeleteTag = async (tagId: string) => {
    const target = tags.find((tag) => tag.id === tagId)
    if (!target) return
    if (!await prepareNoteChange()) return
    const affectedChildren = tags.filter((tag) => tag.parentId === tagId)
    await Promise.all(affectedChildren.map((tag) => noteTagsRepo.update(tag.id, { parentId: null })))
    await noteTagsRepo.remove(tagId)
    const updates = notes
      .filter((note) => note.tags.includes(target.name))
      .map((note) => ({ id: note.id, nextTags: note.tags.filter((tagName) => tagName !== target.name) }))
    if (updates.length > 0) {
      await Promise.all(updates.map((entry) => notesRepo.update(entry.id, { tags: entry.nextTags })))
    }
    const nextNotes = notes.map((note) => {
      const hit = updates.find((entry) => entry.id === note.id)
      return hit ? { ...note, tags: hit.nextTags } : note
    })
    setNotes(nextNotes)
    setTags((current) =>
      recomputeTagCounts(
        current
          .filter((tag) => tag.id !== tagId)
          .map((tag) => (tag.parentId === tagId ? { ...tag, parentId: null } : tag)),
        nextNotes,
      ),
    )
    if (activeTagId === tagId) writeNoteUrl(selectedNoteId, allNotesScope, true)
  }

  const handleDropNoteOnTag = async (noteId: string, tagId: string) => {
    if (!await prepareNoteChange()) return
    const targetTag = tags.find((tag) => tag.id === tagId)
    const targetNote = notes.find((note) => note.id === noteId)
    if (!targetTag || !targetNote) return
    if (!containsTagName(targetNote.tags, targetTag.name)) {
      const updated = await notesRepo.update(noteId, { tags: [...targetNote.tags, targetTag.name] })
      if (!updated) return
      setNotes((current) => current.map((note) => note.id === noteId ? { ...note, tags: updated.tags } : note))
    }
    writeNoteUrl(noteId, { collection: 'notes', tagId, search: '' })
  }

  const handleDropTag = async (dragTagId: string, targetTagId: string | null, mode: 'before' | 'after' | 'inside' | 'root') => {
    if (!dragTagId) return
    if (targetTagId === dragTagId) return
    const byId = new Map(tags.map((tag) => [tag.id, tag]))
    const dragTag = byId.get(dragTagId)
    if (!dragTag) return
    if (targetTagId) {
      const targetTag = byId.get(targetTagId)
      if (!targetTag) return
      if (mode === 'inside') {
        let cursor: string | null | undefined = targetTagId
        while (cursor) {
          if (cursor === dragTagId) return
          cursor = byId.get(cursor)?.parentId ?? null
        }
      }
    }

    const siblingParentId =
      mode === 'root' ? null : mode === 'inside' ? targetTagId : byId.get(targetTagId ?? '')?.parentId ?? null
    const originalParentId = dragTag.parentId ?? null
    const siblings = tags
      .filter((tag) => tag.id !== dragTagId && tag.parentId === siblingParentId)
      .sort((a, b) => a.sortOrder - b.sortOrder)
    let insertIndex = siblings.length
    if (targetTagId && mode !== 'inside') {
      const targetIndex = siblings.findIndex((tag) => tag.id === targetTagId)
      if (targetIndex >= 0) insertIndex = mode === 'before' ? targetIndex : targetIndex + 1
    }
    const reorderedSiblings = [...siblings]
    reorderedSiblings.splice(insertIndex, 0, { ...dragTag, parentId: siblingParentId })
    const siblingSortMap = new Map(reorderedSiblings.map((tag, index) => [tag.id, index + 1]))

    const nextTags = tags.map((tag) => {
      if (tag.id === dragTagId) {
        return {
          ...tag,
          parentId: siblingParentId,
          sortOrder: siblingSortMap.get(tag.id) ?? tag.sortOrder,
        }
      }
      if (tag.parentId === siblingParentId) {
        const nextSortOrder = siblingSortMap.get(tag.id)
        if (nextSortOrder) return { ...tag, sortOrder: nextSortOrder }
      }
      return tag
    })

    const normalizeGroup = (input: NoteTag[], parentId: string | null) => {
      const siblingsInGroup = input.filter((tag) => tag.parentId === parentId).sort((a, b) => a.sortOrder - b.sortOrder)
      const orderMap = new Map(siblingsInGroup.map((tag, index) => [tag.id, index + 1]))
      return input.map((tag) => {
        if (tag.parentId !== parentId) return tag
        const normalizedOrder = orderMap.get(tag.id)
        return normalizedOrder ? { ...tag, sortOrder: normalizedOrder } : tag
      })
    }
    const normalizedTags = normalizeGroup(normalizeGroup(nextTags, siblingParentId), originalParentId)

    const changed = normalizedTags.filter((tag) => {
      const prev = byId.get(tag.id)
      if (!prev) return false
      return prev.parentId !== tag.parentId || prev.sortOrder !== tag.sortOrder
    })
    if (changed.length === 0) return
    await Promise.all(changed.map((tag) => noteTagsRepo.update(tag.id, { parentId: tag.parentId, sortOrder: tag.sortOrder })))
    setTags(recomputeTagCounts(normalizedTags, notes))
  }

  const handleSelectScope = async (collection: NoteSystemCollection, tagId: string | null) => {
    if (!await prepareNoteChange()) return
    const next = { collection, tagId, search: '' }
    const remembered = rememberedScopes.current.get(scopeKey(next))
    next.search = remembered?.search ?? ''
    const candidates = searchNotes(notesInScope(collection, tagId), next.search)
    const id = candidates.find((note) => note.id === remembered?.id)?.id ??
      (candidates.length === 1 ? candidates[0].id : null)
    setOpenPanel(null)
    setMobilePane('list')
    writeNoteUrl(id, next, false, 'list')
  }

  const changeSearch = async (value: string, fromEditor = false) => {
    const key = scopeKey(scope)
    if (value.trim() && (!search.trim() || beforeFind.current?.scope !== key)) {
      const surface = editorSurfaceRef.current
      // display:none makes scrollTop read as zero in the mobile list.
      const top = surface?.clientHeight ? surface.scrollTop :
        mobileReading.current?.id === selectedNoteId ? mobileReading.current.top : 0
      beforeFind.current = { id: selectedNoteId, top, scope: key }
      restoreReading.current = null
    }
    // A prior "new note" request must not take Enter away from Find.
    setFocusNoteId(null)
    // Keep an in-note refinement mounted if a pending save prevents exit.
    if (!fromEditor) {
      setFocusMatch(null)
      setPendingSearch({ key: location.key, value })
    }
    flushEditorRef.current?.()
    if ((imageSaveRef.current || hasUnprotectedEdit()) && !await prepareNoteChange()) return
    if (fromEditor) setFocusMatch(null)
    const candidates = searchNotes(collectionNotes, value)
    const origin = !value.trim() && beforeFind.current?.scope === key ? beforeFind.current : null
    const previousId = origin?.id ?? selectedNoteId ?? (!value.trim() ? rememberedScopes.current.get(key)?.id : null)
    const id = candidates.find((note) => note.id === previousId)?.id ?? null
    if (id && (fromEditor || origin?.id === id)) {
      restoreReading.current = { id, top: origin?.id === id ? origin.top : null, focus: fromEditor }
    }
    if (origin) beforeFind.current = null
    writeNoteUrl(id, { ...scope, search: value }, true, fromEditor && id ? 'editor' : 'list')
  }

  const selectFromList = async (id: string) => {
    if (!await prepareNoteChange()) return
    setOpenPanel(null)
    setMobilePane('editor')
    if (search.trim()) setFocusMatch({id,query:search.trim()})
    writeNoteUrl(id)
  }

  const handleUpdateAppearance = async (patch: Partial<NoteAppearanceSettings>) => {
    const next = await noteAppearanceRepo.upsert({ id: 'note_appearance', ...patch })
    setAppearance(next)
  }

  const formatImportLimit = (bytes: number) => `${Math.round(bytes / (1024 * 1024))}MB`

  const buildImportQueueItem = (file: File): NoteImportQueueItem => {
    const format = getNoteImportFormat(file.name)
    if (!format) {
      return {
        id: createId(),
        file,
        status: 'unsupported',
        message: t('notes.importModal.error.unsupported'),
      }
    }
    if (file.size > MAX_NOTE_IMPORT_FILE_SIZE) {
      return {
        id: createId(),
        file,
        status: 'error',
        message: t('notes.importModal.error.tooLarge', { size: formatImportLimit(MAX_NOTE_IMPORT_FILE_SIZE) }),
      }
    }
    return {
      id: createId(),
      file,
      status: 'ready',
    }
  }

  const handleQueueImportFiles = (files: File[]) => {
    if (files.length === 0) return
    setOpenPanel('import')
    setImportItems((current) => {
      const availableSlots = Math.max(0, MAX_NOTE_IMPORT_FILES - current.length)
      const accepted = files.slice(0, availableSlots).map(buildImportQueueItem)
      if (files.length > availableSlots) {
        setImportNotice(t('notes.importModal.tooMany', { count: MAX_NOTE_IMPORT_FILES }))
      } else {
        setImportNotice(null)
      }
      return [...current, ...accepted]
    })
  }

  const ensureImportedTag = async () => {
    const existing = tags.find((tag) => tag.name.toLowerCase() === IMPORTED_TAG_NAME.toLowerCase())
    if (existing) return existing
    const nextSortOrder = tags.reduce((max, tag) => Math.max(max, tag.sortOrder), 0) + 1
    return await noteTagsRepo.create({
      name: IMPORTED_TAG_NAME,
      icon: undefined,
      pinned: false,
      parentId: null,
      sortOrder: nextSortOrder,
    })
  }

  const handleRunImport = async () => {
    const readyItems = importItems.filter((item) => item.status === 'ready')
    if (readyItems.length === 0 || isImporting) return
    if (!await prepareNoteChange()) return
    if (!canUse('notes.max-count', { noteCount: notes.length + readyItems.length }).allowed) {
      openUpgradeModal('limit-reached', 'notes.max-count')
      return
    }

    setIsImporting(true)
    setImportNotice(null)
    const createdNotes: NoteItem[] = []
    let importedTag: NoteTag | null = null

    try {
      importedTag = await ensureImportedTag()
      for (const item of readyItems) {
        setImportItems((current) => current.map((entry) => (entry.id === item.id ? { ...entry, status: 'importing', message: undefined, warnings: undefined } : entry)))
        try {
          const payload = await parseNoteImportFile(item.file)
          const created = await notesRepo.create({
            title: payload.title,
            contentMd: payload.contentMd,
            contentJson: payload.contentJson,
            editorMode: payload.editorMode,
            tags: [importedTag.name],
          })
          createdNotes.push(created)
          setImportItems((current) =>
            current.map((entry) =>
              entry.id === item.id
                ? {
                    ...entry,
                    status: payload.warnings.length > 0 ? 'warning' : 'imported',
                    title: payload.title,
                    warnings: payload.warnings,
                    message: payload.warnings.length > 0 ? t('notes.importModal.importedWithWarnings') : undefined,
                  }
                : entry,
            ),
          )
        } catch (error) {
          setImportItems((current) =>
            current.map((entry) =>
              entry.id === item.id
                ? {
                    ...entry,
                    status: 'error',
                    message: describeNoteImportError(error),
                  }
                : entry,
            ),
          )
        }
      }
    } finally {
      setIsImporting(false)
    }

    if (createdNotes.length > 0 && importedTag) {
      const nextNotes = [...createdNotes, ...notes]
      const nextTags = tags.some((tag) => tag.id === importedTag?.id) ? tags : [...tags, importedTag]
      setNotes(nextNotes)
      setTags(recomputeTagCounts(nextTags, nextNotes))
      setMobilePane('editor')
      writeNoteUrl(createdNotes[0]?.id ?? null, { collection: 'notes', tagId: importedTag.id, search: '' })
    }
  }

  const handleExportMarkdown = async () => {
    if (!activeNote) return
    const pendingPatch = pendingSaveRef.current?.id === activeNote.id ? pendingSaveRef.current.patch : null
    const note = pendingPatch ? { ...activeNote, ...pendingPatch } : activeNote
    await flushPendingSave()
    const markdown = noteExportMarkdown(note.contentJson, note.contentMd)
    const title = note.title.trim() || t('notes.trash.untitled')
    const body = /^#{1,6}\s/.test(markdown.trimStart()) ? markdown : `# ${title}\n\n${markdown}`
    const blob = new Blob([body], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${(note.title.trim() || 'untitled').replace(/\s+/g, '-').toLowerCase()}.md`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const handleExportPdf = async () => {
    if (!activeNote || isExportingPdf) return
    const pendingPatch = pendingSaveRef.current?.id === activeNote.id ? pendingSaveRef.current.patch : null
    setIsExportingPdf(true)
    try {
      await flushPendingSave()
      const noteForExport = pendingPatch ? { ...activeNote, ...pendingPatch } : activeNote
      await exportNoteAsPdf(noteForExport, appearance)
    } finally {
      setIsExportingPdf(false)
    }
  }

  useEffect(() => {
    if (editorSurfaceRef.current) editorSurfaceRef.current.scrollTop = 0
  }, [selectedNoteId])

  useEffect(() => {
    const origin = restoreReading.current
    if (search.trim() || !isEditorReady || !origin || activeNoteId !== origin.id) return
    const frame = window.requestAnimationFrame(() => {
      const surface = editorSurfaceRef.current
      if (!surface?.clientHeight || restoreReading.current !== origin) return
      if (origin.focus && document.activeElement === document.body) {
        // Focus the reading surface. Focusing ProseMirror here scrolls its
        // initial caret into view and opens the phone keyboard.
        surface.focus({ preventScroll: true })
      }
      if (origin.top !== null) surface.scrollTop = origin.top
      restoreReading.current = null
    })
    return () => window.cancelAnimationFrame(frame)
  }, [activeNoteId, isEditorReady, search, location.key, mobilePane, isFullscreen])

  useEffect(() => {
    if (!openPanel) return
    const active = document.activeElement
    panelFindControl.current = active instanceof HTMLElement && active.closest('.note-find-bar') ? active : null
    const frame = window.requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-note-floating-panel="${openPanel}"][data-state="open"] button:not(:disabled)`)?.focus()
    })
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      if (target.closest('[data-note-floating-panel]')) return
      if (target.closest('[data-note-panel-trigger]')) return
      setOpenPanel(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return
      if (event.target instanceof Element && event.target.closest('[role="dialog"]')) return
      event.preventDefault()
      closeNotePanel()
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.cancelAnimationFrame(frame)
    }
  }, [openPanel, closeNotePanel])

  useEffect(() => {
    if (!isFullscreen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || openPanel) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('[role="dialog"]')) return
      // ProseMirror prevents native Escape even when no command consumes it.
      // Slash and selection menus stop propagation when handling their own Esc.
      if (event.defaultPrevented && !target?.closest('.note-editor__body')) return
      setIsFullscreen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isFullscreen, openPanel])

  const failedSave = failedSaves.find(item => !item.backedUp) ?? failedSaves[0]
  const recoveryError = failedSave ? t(failedSave.backedUp ? 'notes.saveFailed' : 'notes.saveFailedNoBackup')
    : replayFailed ? t('notes.replayFailed') : null
  const availableCopies = recoveredIds.filter(id => notes.some(note => note.id === id))
  const copyId = availableCopies[0]
  const failedPreview = failedSave && previews.get(failedSave.id)
  const copyPreview = previews.get(copyId)
  // Capture focus at removal. An async retry can finish either side of
  // React's commit, when the focused button may already be gone.
  const recoveryPanelRef = useCallback((panel: HTMLDivElement | null) => {
    if (!panel) return
    return () => {
      if (!panel.contains(document.activeElement)) return
      const shell = panel.closest<HTMLElement>('.note-page-shell')
      window.requestAnimationFrame(() => {
        if (!shell?.isConnected || panel.isConnected || document.activeElement !== document.body) return
        const target = shell.querySelector<HTMLElement>('.note-recovery button:not(:disabled)')
          ?? editorSurfaceRef.current?.querySelector<HTMLElement>('.ProseMirror')
        target?.focus({ preventScroll: true })
      })
    }
  }, [])
  const dismissCopy = () => {
    setRecoveredIds(ids => ids.filter(id => id !== copyId))
  }
  const handleRecovery = async (action: 'retry' | 'open') => {
    if (recoveryBusy) return
    setRecoveryBusy(action)
    try {
      if (action === 'open') {
        if (!copyId || !await prepareNoteChange()) return
        setOpenPanel(null)
        setMobilePane('editor')
        setFocusNoteId(copyId)
        writeNoteUrl(copyId, allNotesScope)
        dismissCopy()
      } else if (failedSave) {
        flushEditorRef.current?.()
        const latest = localDrafts.current.get(failedSave.id)
        if (latest) await flushPendingSave(latest)
      } else if (replayFailed) {
        await refresh().catch(error => console.error('[notes] recovery refresh failed', error))
      }
    } finally {
      setRecoveryBusy(null)
    }
  }

  return (
    <section className="note-page-shell flex h-full max-h-full min-h-0" data-note-theme={effectiveTheme} aria-busy={isInitialLoading}>
      {!isFullscreen && <nav className="note-mobile-navigation" aria-label={language === 'zh' ? '笔记视图' : 'Note views'}>
        {(['collections', 'list', 'editor'] as const).map(pane => (
          <button key={pane} type="button" aria-pressed={mobilePane === pane} onClick={() => {
            if (mobilePane === 'editor' && activeNoteId && editorSurfaceRef.current) {
              mobileReading.current = { id: activeNoteId, top: editorSurfaceRef.current.scrollTop }
            }
            if (pane === 'editor' && mobilePane !== 'editor' && activeNoteId && search.trim() &&
              filteredNotes.some(note => note.id === activeNoteId)) {
              if (!focusMatch) setFocusMatch({ id: activeNoteId, query: search.trim() })
              // A pending search can still commit the list pane after this tap.
              // Replace that history entry without adding an extra Back step.
              writeNoteUrl(activeNoteId, scope, true, 'editor')
            }
            setOpenPanel(null)
            setMobilePane(pane)
          }}>
            {language === 'zh' ? { collections: '标签与分类', list: '笔记列表', editor: '编辑笔记' }[pane] : { collections: 'Collections', list: 'Notes', editor: 'Editor' }[pane]}
          </button>
        ))}
      </nav>}
      {!isInitialLoading && recoveryError && (
        <div ref={recoveryPanelRef} className="note-recovery">
          <div className="note-recovery__message" role="alert">
            <strong>{recoveryError}</strong>
            {failedPreview && <span key={failedSave.id}>{failedPreview.title}</span>}
          </div>
          <Button type="button" size="sm" aria-busy={recoveryBusy === 'retry'} aria-disabled={!!recoveryBusy}
            onClick={() => handleRecovery('retry')}>{t('error.retry')}</Button>
        </div>
      )}
      {!isInitialLoading && copyPreview && (
        <div ref={recoveryPanelRef} className="note-recovery">
          <div className="note-recovery__message" role="status" aria-atomic="true">
            <strong>{t('notes.recovered')} · <AppNumber value={availableCopies.length} /></strong>
            <span key={copyId}>{[copyPreview.title, copyPreview.excerpt].filter(Boolean).join(' · ')}</span>
          </div>
          <Button type="button" size="sm" aria-busy={recoveryBusy === 'open'} aria-disabled={!!recoveryBusy}
            onClick={() => handleRecovery('open')}>{t('settings.data.sync.conflicts.openCopy')}</Button>
          <Button type="button" size="icon" variant="ghost" aria-label={t('notes.dismissRecovery')}
            onClick={dismissCopy} disabled={!!recoveryBusy}><X aria-hidden="true" /></Button>
        </div>
      )}
      <div className="note-page-shell__content note-page" data-hide-collections={collectionsHidden} data-mobile-pane={isFullscreen ? 'editor' : mobilePane} data-fullscreen={isFullscreen ? 'true' : 'false'}>
        {isInitialLoading ? (
          <div className="note-page__loading" data-testid="note-page-loader">
            <BrandLoader
              variant="inline"
              label={t('notes.loading')}
              showSignature={false}
              theme={effectiveTheme === 'graphite' ? 'dark' : 'light'}
            />
          </div>
        ) : (
          <>
            <NoteSidebar
              className="note-page-column note-page-column--sidebar"
              scrollContainerRef={sidebarScrollRef}
              tags={tagsWithCounts}
              tagLabelMap={projectTagLabels}
              activeCollection={activeTagId ? null : activeCollection}
              activeTagId={activeTagId}
              noteCounts={noteCounts}
              onSelectCollection={(collection) => handleSelectScope(collection, null)}
              onSelectTag={(tagId) => handleSelectScope('notes', tagId)}
              onTogglePinTag={handleTogglePinTag}
              onCreateTag={handleCreateTag}
              onRenameTag={handleRenameTag}
              onDeleteTag={handleDeleteTag}
              onDropNoteOnTag={handleDropNoteOnTag}
              onDropTag={handleDropTag}
            />
            <NoteBrowser
              collectionsHidden={collectionsHidden}
              onToggleCollections={() => setCollectionsHidden((hidden) => !hidden)}
              className="note-page-column note-page-column--browser"
              scrollContainerRef={browserScrollRef}
              notes={filteredNotes}
              totalCount={collectionNotes.length}
              previews={previews}
              selectedNoteId={activeNote?.id ?? null}
              collectionLabel={collectionLabel}
              tagLabelMap={projectTagLabels}
              linkedTaskTitles={linkedTaskTitles}
              mode={activeCollection === 'trash' ? 'trash' : 'notes'}
              onSelectNote={selectFromList}
              onNewNote={handleCreate}
              onTogglePin={handleTogglePinNote}
              onTrashNote={handleTrashNote}
              onRestoreNote={handleRestoreNote}
              onDeleteNote={handleDeletePermanently}
              sortBy={sortBy}
              onSortChange={setSortBy}
              search={search}
              onSearchChange={changeSearch}
            />
            <div className="note-page-column note-page-column--editor relative flex min-w-0 flex-1">
              {activeNote ? (
                <div className="contents">
                  {isEditorReady ? (
                    <NoteEditor
                      key={activeNote.id}
                      noteId={activeNote.id}
                      readOnly={activeCollection === 'trash'}
                      surfaceRef={editorSurfaceRef}
                      findText={search.trim()}
                      focusFind={focusMatch?.id === activeNote.id && focusMatch.query === search.trim() ? focusMatch : undefined}
                      onCloseFind={() => void changeSearch('', true)}
                      value={activeNoteValue}
                      appearance={appearance}
                      isFullscreen={isFullscreen}
                      onToggleFullscreen={() => { setMobilePane('editor'); setIsFullscreen((current) => !current) }}
                      onOpenInfo={() => setOpenPanel((current) => (current === 'info' ? null : 'info'))}
                      onOpenAppearance={() => setOpenPanel((current) => (current === 'appearance' ? null : 'appearance'))}
                      onImport={activeCollection === 'trash' ? undefined : () => setOpenPanel((current) => (current === 'import' ? null : 'import'))}
                      onExport={() => setOpenPanel((current) => (current === 'export' ? null : 'export'))}
                      onCreateTask={activeCollection === 'trash' ? undefined : openTaskDraft}
                      taskDialogOpen={Boolean(taskDraft)}
                      onPendingChange={() => {
                        pendingInput.current = true
                        holdingEditor.current = true
                        onSaving?.(true)
                      }}
                      onChange={handleUpdateNote}
                      flushRef={flushEditorRef}
                      onImagePaste={handleImagePaste}
                      copyFocus={copyFocus}
                      autoFocus={!search.trim() && focusNoteId === activeNote.id}
                      onReturn={returnPath ? async () => {
                        if (!await prepareNoteChange()) return
                        navigate(returnPath)
                      } : undefined}
                      returnLabel={returnPath ? t(returnPath.startsWith('/crm?') ? 'navigation.backToCustomer' : returnPath.startsWith('/projects/') ? 'navigation.backToProject' : 'navigation.backToTask') : undefined}
                    />
                  ) : (
                    <div className="note-page__loading" data-testid="note-editor-loader">
                      <BrandLoader
                        variant="inline"
                        label={t('notes.loading')}
                        showSignature={false}
                        theme={effectiveTheme === 'graphite' ? 'dark' : 'light'}
                      />
                    </div>
                  )}
                  <InfoPopover
                    open={openPanel === 'info'}
                    note={activeNoteForInfo}
                    onClose={closeNotePanel}
                    onNavigateToHeading={handleNavigateToHeading}
                    onNavigateToNote={async (id) => {
                      if (!await prepareNoteChange()) return
                      setOpenPanel(null)
                      setMobilePane('editor')
                      writeNoteUrl(id, filteredNotes.some((note) => note.id === id) ? scope : allNotesScope)
                    }}
                  />
                  <AppearanceModal open={openPanel === 'appearance'} settings={appearance} onClose={closeNotePanel} onUpdate={handleUpdateAppearance} />
                  <ExportModal
                    open={openPanel === 'export'}
                    noteTitle={activeNote?.title.trim() || t('notes.trash.untitled')}
                    onClose={closeNotePanel}
                    onExportMarkdown={handleExportMarkdown}
                    onExportPdf={handleExportPdf}
                    isExportingPdf={isExportingPdf}
                  />
                </div>
              ) : (
                <div className="note-page__unselected" role="status" aria-live="polite">
                  <div className="note-page__unselected-card">
                    <Doodle name="sitting-reading" className="note-page__unselected-art" />
                    <h2>{search.trim() && !filteredNotes.length
                      ? (language === 'zh' ? '没有匹配的笔记' : 'No matching notes')
                      : activeCollection === 'trash' && !trash.length ? t('notes.trash.empty') : t('notes.unselected.title')}</h2>
                    <p>{search.trim() && !filteredNotes.length
                      ? (language === 'zh' ? '更换关键词或清除搜索。' : 'Try another keyword or clear your search.')
                      : activeCollection === 'trash'
                        ? (language === 'zh' ? '移入回收站的笔记可在此预览和恢复。' : 'Preview or restore notes from the trash here.')
                        : t('notes.unselected.description')}</p>
                    {activeCollection !== 'trash' && !search.trim() && <div className="note-page__unselected-actions">
                      <button type="button" className="note-page__unselected-action" onClick={handleCreate}>
                        {t('modules.note.new')}
                      </button>
                      <button
                        type="button"
                        className="note-page__unselected-action note-page__unselected-action--secondary"
                        data-note-panel-trigger="import"
                        onClick={() => setOpenPanel((current) => (current === 'import' ? null : 'import'))}
                      >
                        {t('notes.import')}
                      </button>
                    </div>}
                  </div>
                </div>
              )}
              <NoteImportPanel
                open={openPanel === 'import'}
                items={importItems}
                importing={isImporting}
                notice={importNotice}
                onClose={closeNotePanel}
                onFiles={handleQueueImportFiles}
                onImport={handleRunImport}
                onClear={() => {
                  setImportItems([])
                  setImportNotice(null)
                }}
              />
            </div>
          </>
        )}
      </div>
      <Dialog
        open={Boolean(taskDraft)}
        title={t('notes.createTaskFromNote')}
        onClose={() => { if (!isCreatingTask) setTaskDraft(null) }}
        panelClassName="note-task-dialog"
      >
        {taskDraft ? (
          <form className="note-task-dialog__form" onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) {
              event.preventDefault()
              event.stopPropagation()
            }
          }} onSubmit={(event) => { event.preventDefault(); void handleCreateTaskFromNote() }}>
            <label className="note-task-dialog__field">
              <span>{t('notes.taskTitle')}</span>
              <input
                autoFocus
                required
                maxLength={180}
                value={taskDraft.title}
                onChange={(event) => setTaskDraft((current) => current ? { ...current, title: event.target.value } : current)}
              />
            </label>
            {taskDraft.intent === 'waiting' ? <label className="note-task-dialog__field">
              <span>{t('tasks.drawer.waitingOn')}</span>
              <input required maxLength={180} value={taskDraft.waitingOn}
                placeholder={t('tasks.drawer.waitingOnPlaceholder')}
                onChange={(event) => setTaskDraft((current) => current ? { ...current, waitingOn: event.target.value } : current)} />
            </label> : null}
            {taskDraft.intent === 'reminder' ? <label className="note-task-dialog__field">
              <span>{t('tasks.drawer.reminder')}</span>
              <input required type="datetime-local" value={taskDraft.reminderLocal}
                min={new Date(Date.now() - new Date().getTimezoneOffset() * 60_000 + 60_000).toISOString().slice(0, 16)}
                onChange={(event) => setTaskDraft((current) => current ? { ...current, reminderLocal: event.target.value } : current)} />
            </label> : null}
            <label className="note-task-dialog__field">
              <span>{t('notes.taskProject')}</span>
              <select
                value={taskDraft.projectId}
                onChange={(event) => setTaskDraft((current) => current ? { ...current, projectId: event.target.value } : current)}
              >
                <option value="">{t('notes.taskNoProject')}</option>
                {taskProjectOptions.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
              </select>
            </label>
            <div className="note-task-dialog__actions">
              <button type="button" onClick={() => setTaskDraft(null)} disabled={isCreatingTask}>{t('tasks.cancel')}</button>
              <button type="submit" disabled={isCreatingTask || !taskDraft.title.trim()}>{t('notes.taskCreate')}</button>
            </div>
          </form>
        ) : null}
      </Dialog>
    </section>
  )
}
