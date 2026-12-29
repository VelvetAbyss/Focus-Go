import { notifyEditorCommit } from '../../../shared/navigation/editorCommits'
import { captureCopyFocus, restoreEditorFocus, type CopyFocus } from '../../../shared/util/restoreEditorFocus'
import { Fragment, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useOpenRequest } from '../../../shared/navigation/openRequest'
import { diaryRepo } from '../../../data/repositories/diaryRepo'
import type { DiaryEntry, WeatherSnapshot as DiaryWeatherSnapshot } from '../../../data/models/types'
import { useI18n } from '../../../shared/i18n/useI18n'
import { toDateKey } from '../../../shared/utils/time'
import { getWeatherSnapshot } from '../../weather/weatherRuntime'
import { getWeatherCodeMeta } from '../../weather/weatherCodeMeta'
import { getWeatherIconMeta } from '../../weather/weatherIcons'
import DiaryEditor from '../components/DiaryEditor'
import type { DiaryEditorValue } from '../components/DiaryEditor'
import { ChevronLeft, ChevronRight, Ellipsis, Plus, Trash2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { readDiaryFont } from '../../../shared/prefs/preferences'
import ActiveIndicator from '../../../shared/motion/ActiveIndicator'
import { navigateTabs } from '../../../shared/ui/tabNavigation'
import { SELECTED_TAB } from '../../../shared/motion/indicatorSelectors'
import { diaryDisplayText } from '../diaryText'
import { stripImageMarkdown } from '../../notes/model/noteStats'
import { markdownToPreview } from '../../../shared/utils/markdownPreview'
import { createId } from '../../../shared/utils/ids'
import { onPrepareAppUpdate } from '../../../shared/runtime/updateLifecycle'
import { diaryOwner, unsavedDiaryEdits, type DiaryEdit, type DiaryEditGuard } from '../unsavedDiaryEdits'
import Doodle from '../../../shared/ui/Doodle'
import { rememberCurrentUserRecentCommandTarget } from '../../../shared/ui/recentCommandTargets'
import { pickMonthAgoEntry } from '../monthAgo'
import './diary-page.css'

type ViewMode = 'day' | 'week' | 'month'

const readView = (value: string | null): ViewMode => value === 'week' || value === 'month' ? value : 'day'

const validDateKey = (value: string | null): value is string => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T12:00:00`)
  return Number.isFinite(date.getTime()) && toDateKey(date) === value
}

// ── date range helpers ──────────────────────────────────────────────────────

function addDays(dateKey: string, n: number): string {
  const d = new Date(`${dateKey}T00:00:00`)
  d.setDate(d.getDate() + n)
  return toDateKey(d)
}

// Monday-first, like the calendar, the date picker and the weekly recap.
function startOfWeek(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00`)
  const day = (d.getDay() + 6) % 7
  d.setDate(d.getDate() - day)
  return toDateKey(d)
}

function endOfWeek(dateKey: string): string {
  return addDays(startOfWeek(dateKey), 6)
}

function startOfMonth(dateKey: string): string {
  return `${dateKey.slice(0, 7)}-01`
}

function endOfMonth(dateKey: string): string {
  const [year, month] = dateKey.split('-').map(Number)
  const d = new Date(year, month, 0)
  return toDateKey(d)
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function formatHeadlineDate(dateKey: string, locale: 'en' | 'zh'): string {
  const date = new Date(`${dateKey}T00:00:00`)
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(date)
}

// Only a change of period should move the title. Changing the active entry
// within a week leaves the title in place, including on history navigation.
function DiaryPeriodLabel({ view, from, to, today }: {
  view: ViewMode
  from: string
  to: string
  today: string
}) {
  const { t, language } = useI18n()
  const previous = useRef({ view, from })
  const label = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const last = previous.current
    previous.current = { view, from }
    if (label.current && last.view === view && last.from !== from) {
      label.current.dataset.direction = from > last.from ? 'next' : 'previous'
    }
  }, [from, view])

  const title = useMemo(() => {
    const region = language === 'zh' ? 'zh-CN' : 'en-US'
    const start = new Date(`${from}T12:00:00`)
    if (view === 'month') return start.toLocaleDateString(region, { year: 'numeric', month: 'long' })
    if (view === 'day') {
      if (from === today) return t('diary.today')
      if (from === addDays(today, -1)) return t('diary.yesterday')
      return start.toLocaleDateString(region, { year: 'numeric', month: 'short', day: 'numeric' })
    }
    const end = new Date(`${to}T12:00:00`)
    const format = new Intl.DateTimeFormat(region, { month: 'short', day: 'numeric' })
    const year = new Intl.DateTimeFormat(region, { year: 'numeric' })
    const crossesYear = start.getFullYear() !== end.getFullYear()
    return (
      <>
        <span className="diary-period-year">
          {crossesYear ? `${year.format(start)} – ${year.format(end)}` : year.format(start)}
        </span>
        <span>{crossesYear || language === 'zh'
          ? `${format.format(start)} – ${format.format(end)}`
          : format.formatRange(start, end)}</span>
      </>
    )
  }, [from, language, t, to, today, view])

  return (
    <span className="diary-page__period-label min-w-0 flex-1 text-center font-semibold" aria-live="polite" aria-atomic="true">
      <span className="diary-period-title" key={view + from} ref={label}>{title}</span>
    </span>
  )
}

function preferredMonthDay(dateKey: string, params: URLSearchParams): number {
  const day = Number(dateKey.slice(-2))
  const anchor = Number(params.get('monthDay'))
  return Number.isInteger(anchor) && anchor > day && anchor <= 31 && dateKey === endOfMonth(dateKey) ? anchor : day
}

function navigatePeriod(dateKey: string, view: ViewMode, dir: -1 | 1, preferredDay: number): string {
  if (view === 'day') return addDays(dateKey, dir)
  if (view === 'week') return addDays(dateKey, dir * 7)
  const [year, month] = dateKey.split('-').map(Number)
  const lastDay = new Date(year, month + dir, 0).getDate()
  return toDateKey(new Date(year, month - 1 + dir, Math.min(preferredDay, lastDay)))
}

function getRangeForView(dateKey: string, view: ViewMode): [string, string] {
  if (view === 'day') return [dateKey, dateKey]
  if (view === 'week') return [startOfWeek(dateKey), endOfWeek(dateKey)]
  return [startOfMonth(dateKey), endOfMonth(dateKey)]
}

// ── streak calculation ──────────────────────────────────────────────────────

function calcStreak(entries: DiaryEntry[], today: string): number {
  const days = new Set(entries.filter((e) => !e.deletedAt).map((e) => e.dateKey))
  let streak = 0
  let cursor = today
  while (days.has(cursor)) {
    streak += 1
    cursor = addDays(cursor, -1)
  }
  return streak
}

function calcWordCount(contentMd: string): number {
  const text = diaryDisplayText(stripImageMarkdown(contentMd)).replace(/[#*`>_~[\]() -]/g, ' ').trim()
  if (!text) return 0
  const isCjk = /[\u3400-\u9fff]/.test(text)
  if (isCjk) return text.replace(/\s+/g, '').length
  return text.split(/\s+/).filter(Boolean).length
}

function getDiaryMoment(date = new Date()) {
  const hour = date.getHours()
  if (hour < 6) return { eyebrowKey: 'diary.moment.quietHours', noteKey: 'diary.moment.quietHoursNote' } as const
  if (hour < 11) return { eyebrowKey: 'diary.moment.softMorning', noteKey: 'diary.moment.softMorningNote' } as const
  if (hour < 17) return { eyebrowKey: 'diary.moment.middayPause', noteKey: 'diary.moment.middayPauseNote' } as const
  if (hour < 21) return { eyebrowKey: 'diary.moment.eveningUnwind', noteKey: 'diary.moment.eveningUnwindNote' } as const
  return { eyebrowKey: 'diary.moment.nightReflection', noteKey: 'diary.moment.nightReflectionNote' } as const
}

function getLocalizedWeatherLabel(code: number, fallback: string, locale: 'en' | 'zh') {
  const key = getWeatherCodeMeta(code).label

  const zhMap: Record<string, string> = {
    Clear: '晴',
    'Mainly clear': '基本晴朗',
    'Partly cloudy': '局部多云',
    Overcast: '阴天',
    Fog: '雾',
    'Rime fog': '雾凇雾',
    'Light drizzle': '小毛雨',
    Drizzle: '毛雨',
    'Dense drizzle': '浓毛雨',
    'Freezing drizzle': '冻毛雨',
    'Dense freezing drizzle': '强冻毛雨',
    'Light rain': '小雨',
    Rain: '雨',
    'Heavy rain': '大雨',
    'Freezing rain': '冻雨',
    'Heavy freezing rain': '强冻雨',
    'Light snow': '小雪',
    Snow: '雪',
    'Heavy snow': '大雪',
    'Snow grains': '米雪',
    'Heavy showers': '强阵雨',
    'Violent showers': '暴阵雨',
    'Snow showers': '阵雪',
    'Heavy snow showers': '强阵雪',
    Thunderstorm: '雷暴',
    'Thunder + hail': '雷暴伴冰雹',
    'Severe thunder + hail': '强雷暴伴冰雹',
    Unknown: '未知',
  }

  if (locale === 'zh') return zhMap[key] ?? fallback
  return key || fallback
}

// ── component ──────────────────────────────────────────────────────────────

type DiaryPageProps = {
  requestedKey?: string
  onSaving?: (busy: boolean) => void
}

const DiaryPage = ({ requestedKey, onSaving }: DiaryPageProps) => {
  const navigate = useNavigate()
  const { t, language } = useI18n()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const locale = language
  const today = toDateKey()
  const [view, setView] = useState<ViewMode>(() => readView(new URLSearchParams(window.location.search).get('view')))
  const diaryFont = readDiaryFont()

  const [selectedDateKey, setSelectedDateKey] = useState(() => {
    const date = new URLSearchParams(window.location.search).get('date')
    return validDateKey(date) ? date : today
  })
  const [rows, setRows] = useState<DiaryEntry[]>([])
  const [from, to] = getRangeForView(selectedDateKey, view)
  const [rangeResult, setRangeResult] = useState<{ from: string; to: string; failed: boolean } | null>(null)
  const rangeReady = rangeResult?.from === from && rangeResult.to === to
  const rangeFailed = rangeReady && rangeResult.failed
  const [allEntries, setAllEntries] = useState<DiaryEntry[]>([])
  const [rangeRevision, setRangeRevision] = useState(0)
  const rangeRequestRef = useRef(0)
  const allEntriesRevisionRef = useRef(0)
  const allEntriesRef = useRef<DiaryEntry[]>([])
  allEntriesRef.current = allEntries
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const linkedId = searchParams.get('entry')
  const resolvingEntry = !!linkedId && selectedId !== linkedId
  // A previous day may be part of the newly selected week. Do not expose
  // a partial list as the whole period. Keep any active draft editable.
  // A backdated entry has today's creation time. Group by diary date first.
  const entries = useMemo(() => rows.filter(entry =>
    entry.dateKey >= from && entry.dateKey <= to &&
    ((rangeReady && !rangeFailed) || entry.id === selectedId),
  ).sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.entryAt - a.entryAt),
  [rows, from, to, rangeReady, rangeFailed, selectedId])
  const [editorValue, setEditorValue] = useState<DiaryEditorValue>({ contentMd: '', contentJson: null })
  const [saveError, setSaveError] = useState<'backup' | 'failed' | null>(null)
  const [blockedImage, setBlockedImage] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [owner] = useState(diaryOwner)
  const [recovered, setRecovered] = useState<DiaryEntry | null>(null)
  const flushEditorRef = useRef<(() => void) | null>(null)
  const mounted = useRef(true)
  const entryWritesRef = useRef<Map<string, Promise<DiaryEntry>>>(new Map())
  const selectedIdRef = useRef<string | null>(null)
  const selectedEntryRef = useRef<DiaryEntry | null>(null)
  // A freshly created entry takes the caret so writing starts without an extra click.
  const copyFocus = useRef<CopyFocus | null>(null)
  const [focusEntryId, setFocusEntryId] = useState<string | null>(null)
  const [entriesReady, setEntriesReady] = useState(false)
  const handledDiarySearchRef = useRef<string | null>(null)
  const selectionRequestRef = useRef(0)
  const imageInsert = useRef<Promise<boolean> | null>(null)
  const imageSave = useRef<Promise<boolean> | null>(null)
  const unprotectedEntry = useRef<string | null>(null)
  const leaving = useRef(0)
  useLayoutEffect(() => {
    // A later route request supersedes an in-page switch waiting for a file.
    if (!requestedKey) return
    selectionRequestRef.current++
    if (unprotectedEntry.current && !imageSave.current) navigate(location, { replace: true, state: location.state })
  }, [requestedKey, navigate, location])
  const replayed = useRef(new WeakSet<DiaryEdit>())

  const writeDiaryUrl = useCallback((entryId: string | null, nextView: ViewMode, dateKey: string, options: {
    replace?: boolean
    preferredDay?: number
  } = {}) => {
    selectionRequestRef.current += 1
    const next = new URLSearchParams(window.location.search)
    const preferredDay = options.preferredDay ?? (next.get('date') === dateKey ? preferredMonthDay(dateKey, next) : undefined)
    if (entryId) next.set('entry', entryId)
    else next.delete('entry')
    next.set('view', nextView)
    next.set('date', dateKey)
    // Preserve the original day through short months, including back/forward
    // and reload. Ordinary links and explicit selections need no extra state.
    if (nextView === 'month' && preferredDay && preferredDay > Number(dateKey.slice(-2))) {
      next.set('monthDay', String(preferredDay))
    } else {
      next.delete('monthDay')
    }
    handledDiarySearchRef.current = `?${next.toString()}`
    setSearchParams(next, { replace: options.replace })
  }, [setSearchParams])

  // Each editing session owns a separate journal slot. Stash before
  // starting the async write, including during navigation or pagehide.
  const inflightWrites = useRef(new Map<string, DiaryEdit>())
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  // Keep refs in sync
  useEffect(() => { selectedIdRef.current = selectedId }, [selectedId])

  // "New entry" persists a row immediately so the editor has something to
  // save into. If the user leaves it without writing anything, drop it —
  // otherwise blank rows pile up in the list and inflate the stats.
  const blankDraftIdsRef = useRef<Set<string>>(new Set())
  const previousSelectedIdRef = useRef<string | null>(null)
  useEffect(() => {
    const previousId = previousSelectedIdRef.current
    previousSelectedIdRef.current = selectedId
    if (!previousId || previousId === selectedId || !blankDraftIdsRef.current.has(previousId)) return
    blankDraftIdsRef.current.delete(previousId)
    // The outgoing editor flushes its debounce during unmount. Give it a turn
    // to register the write before deciding whether this draft is blank.
    window.setTimeout(() => {
      void (async () => {
        try {
          await entryWritesRef.current.get(previousId)
        } catch {
          return // Keep the draft if saving failed.
        }
        if (inflightWrites.current.has(previousId) || !await diaryRepo.discardIfBlank(previousId, owner)) return
        allEntriesRevisionRef.current += 1
        setRows((prev) => prev.filter((entry) => entry.id !== previousId))
        setAllEntries((prev) => prev.filter((entry) => entry.id !== previousId))
      })().catch(() => setSaveError('failed'))
    }, 0)
  }, [owner, selectedId])

  // Load range entries for timeline
  useEffect(() => {
    if (!entriesReady) return
    const request = ++rangeRequestRef.current
    setRangeResult(prev => prev?.from === from && prev.to === to ? prev : null)
    diaryRepo.listByRange(from, to).then((items) => {
      if (request !== rangeRequestRef.current) return
      setRows(items.filter((e) => !e.deletedAt))
      setRangeResult({ from, to, failed: false })
    }).catch(() => {
      if (request === rangeRequestRef.current) setRangeResult({ from, to, failed: true })
    })
    return () => { rangeRequestRef.current += 1 }
  }, [entriesReady, rangeRevision, from, to])

  // Resolve crash recovery before the timeline can expose an older copy.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const edits = unsavedDiaryEdits.list()
      if (edits.length) {
        const rows = edits.some(edit => !edit.patch.guard) ? await diaryRepo.list() : []
        for (const edit of edits) {
          if (cancelled) return
          const target = edit.patch.guard?.base ?? rows.find(entry => entry.id === edit.id)
          // Old unscoped journals have no evidence of who owned a missing row.
          if (!target) continue
          const guard = edit.patch.guard ?? {
            base: target, owner, copyId: 'diary-copy-' + edit.id + '-' + edit.at, unverified: true,
          }
          try {
            const saved = await diaryRepo.replay({
              ...target, contentMd: edit.patch.contentMd, contentJson: edit.patch.contentJson ?? null,
            }, guard)
            unsavedDiaryEdits.acknowledge(edit)
            if (!cancelled && saved && saved.id !== edit.id) setRecovered(saved)
          } catch {
            if (cancelled) return
            replayed.current.add(edit)
            inflightWrites.current.set(edit.id, edit)
            setSaveError('backup')
          }
        }
      }
      // A new entry may be created while the initial read is in flight.
      let rows: DiaryEntry[]
      let revision: number
      do {
        revision = allEntriesRevisionRef.current
        rows = await diaryRepo.listActive()
      } while (revision !== allEntriesRevisionRef.current)
      if (cancelled) return
      setAllEntries(rows)
      setEntriesReady(true)
    })().catch(() => {
      if (cancelled) return
      setSaveError('failed')
      setEntriesReady(true)
    })
    return () => { cancelled = true }
  }, [owner])

  const handleImagePaste = (inserted: Promise<boolean>) => {
    const entryId = selectedEntryRef.current?.id
    selectionRequestRef.current++
    onSaving?.(true)
    // DiaryEditor flushes the inserted image synchronously before resolving.
    // Keep the source editor mounted through its write, even for an empty draft.
    const batch = imageInsert.current ? Promise.all([imageInsert.current, inserted]).then(results => results.every(Boolean)) : inserted
    imageInsert.current = batch
    const saving = batch.catch(() => false).then(async ok => {
      if (imageInsert.current === batch) imageInsert.current = null
      if (!entryId) return false
      // More typing can queue a newer write while the image is saving.
      let pending
      do {
        pending = entryWritesRef.current.get(entryId)
        await pending?.catch(() => undefined)
      } while (pending !== entryWritesRef.current.get(entryId))
      return ok && !inflightWrites.current.has(entryId)
    }).catch(() => false).then(ok => {
      if (imageSave.current === saving) {
        imageSave.current = null
        const redirect = !ok && (window.location.pathname !== location.pathname || window.location.search !== location.search)
        // Releasing before the redirect would unmount the editor and lose the
        // error. If neither storage path worked, keep guarding the original.
        const finish = () => {
          if (redirect) navigate(location, { replace: true, state: location.state })
          if (!unprotectedEntry.current) onSaving?.(false)
        }
        if (redirect) startTransition(finish)
        else finish()
      }
      return ok
    })
    imageSave.current = saving
  }

  const flushSave = useCallback(async (switching = false) => {
    if (switching) leaving.current++
    try {
      do {
        if (imageSave.current && !await imageSave.current) return false
        flushEditorRef.current?.()
        const id = selectedEntryRef.current?.id
        if (id) await entryWritesRef.current.get(id)?.catch(() => undefined)
      } while (imageSave.current)
      return !unprotectedEntry.current
    } finally {
      if (switching) leaving.current--
    }
  }, [])

  const showEntry = useCallback((entry: DiaryEntry) => {
    const cached = allEntriesRef.current.find(item => item.id === entry.id)
    const latest = cached && cached.updatedAt > entry.updatedAt ? cached : entry
    selectedEntryRef.current = latest
    setSelectedId(latest.id)
    setEditorValue(inflightWrites.current.get(entry.id)?.patch ?? {
      contentMd: latest.contentMd, contentJson: latest.contentJson ?? null,
    })
  }, [])

  const selectEntry = useCallback(async (entry: DiaryEntry) => {
    const request = ++selectionRequestRef.current
    if (selectedEntryRef.current?.id === entry.id) return
    if (!await flushSave(true) || request !== selectionRequestRef.current) return
    setSelectedDateKey(entry.dateKey)
    showEntry(entry)
    writeDiaryUrl(entry.id, view, entry.dateKey)
  }, [flushSave, showEntry, view, writeDiaryUrl])

  // Reopening the current result should preserve the caret and unsaved text.
  useOpenRequest('diary', entriesReady, id => {
    if (id !== selectedEntryRef.current?.id) return
    window.requestAnimationFrame(() => restoreEditorFocus(document.querySelector<HTMLElement>('.diary-page .ProseMirror')))
  })

  const applyDiarySearch = useCallback((search: string) => {
    handledDiarySearchRef.current = search
    const request = ++selectionRequestRef.current
    const params = new URLSearchParams(search)
    const id = params.get('entry')
    const entry = id ? allEntries.find((item) => item.id === id) : null
    if (id && !entry) {
      params.delete('entry')
      setSearchParams(params, { replace: true })
      return
    }
    const nextView = readView(params.get('view'))
    const requestedDate = params.get('date')
    let nextDate = validDateKey(requestedDate) ? requestedDate : entry?.dateKey ?? today
    let resolvedView = nextView
    if (entry) {
      const [from, to] = getRangeForView(nextDate, nextView)
      if (entry.dateKey < from || entry.dateKey > to) resolvedView = 'day'
      nextDate = entry.dateKey
    }
    setView(resolvedView)
    setSelectedDateKey(nextDate)
    if (entry) {
      void flushSave(true).then(() => {
        if (request !== selectionRequestRef.current) return
        showEntry(entry)
        setFocusEntryId(entry.id)
        window.requestAnimationFrame(() => restoreEditorFocus(document.querySelector<HTMLElement>('.diary-page .ProseMirror')))
      })
    } else if (selectedEntryRef.current) {
      void flushSave(true).then(() => {
        if (request !== selectionRequestRef.current) return
        selectedEntryRef.current = null
        setSelectedId(null)
        setEditorValue({ contentMd: '', contentJson: null })
      })
    }
  }, [allEntries, flushSave, setSearchParams, showEntry, today])

  useEffect(() => {
    // React Router can update window.history before this effect sees the new
    // location. Never let the previous URL clear a freshly selected entry.
    if (!entriesReady || location.search !== window.location.search || handledDiarySearchRef.current === location.search) return
    applyDiarySearch(location.search)
  }, [applyDiarySearch, entriesReady, location.search])

  useEffect(() => {
    const onHistory = () => {
      // The router replays its latest location when the paste settles.
      if (imageSave.current || unprotectedEntry.current) return
      if (!entriesReady) {
        handledDiarySearchRef.current = null
        return
      }
      // Two history updates can cancel out before React Router commits an
      // intermediate location. The browser URL is authoritative on popstate.
      const search = window.location.search
      if (handledDiarySearchRef.current !== search) applyDiarySearch(search)
    }
    window.addEventListener('popstate', onHistory)
    return () => window.removeEventListener('popstate', onHistory)
  }, [applyDiarySearch, entriesReady])

  const persistEdit = useCallback((write: DiaryEdit, previous?: DiaryEdit) => {
    const { id: entryId, patch: next } = write
    const guard = next.guard
    if (!guard) return
    // Only compare against what the editor actually showed. A list refresh
    // may already contain a different version or a different editor's text.
    const save = async () => {
      const updated = await diaryRepo.update({
        ...guard.base, contentMd: next.contentMd, contentJson: next.contentJson ?? null,
      }, guard)
      // A conflict changes the editor key. Give the image time to enqueue
      // its own write against this copy before remounting. Waiting for the
      // write itself here would deadlock the per-entry queue.
      if (updated.id !== entryId && selectedEntryRef.current?.id === entryId) {
        while (imageInsert.current) await imageInsert.current.catch(() => false)
      }
      return updated
    }
    const pending = entryWritesRef.current.get(entryId)
    const promise = pending ? pending.then(updated => {
      // Advance each link, even if a third edit arrived during the first.
      guard.base = updated
      guard.unverified = false
      return save()
    }, save) : save()
    entryWritesRef.current.set(entryId, promise)
    void promise.then((updated) => {
      const copied = updated.id !== entryId
      if (copied && selectedEntryRef.current?.id === entryId) flushEditorRef.current?.()
      const latest = inflightWrites.current.get(entryId)
      if (latest && latest !== write && latest.patch.guard) {
        // A subsequent edit is already queued. Advance its base to our own
        // acknowledged version, including the target id if we split.
        latest.patch.guard.base = updated
        latest.patch.guard.unverified = false
        unsavedDiaryEdits.stash(latest)
      }
      unsavedDiaryEdits.acknowledge(write)
      if (previous) unsavedDiaryEdits.acknowledge(previous)
      if (latest !== write) return
      inflightWrites.current.delete(entryId)
      if (!mounted.current) return
      notifyEditorCommit({ kind: 'diary', record: updated, replaces: copied ? entryId : undefined })
      if (unprotectedEntry.current === entryId) {
        unprotectedEntry.current = null
        setBlockedImage(false)
        if (!imageSave.current) onSaving?.(false)
      }
      if (selectedEntryRef.current?.id === entryId) {
        selectedEntryRef.current = updated
        if (copied) {
          copyFocus.current = captureCopyFocus(document.querySelector<HTMLElement>('.diary-page .ProseMirror'), updated.id)
          setSelectedId(updated.id)
          setFocusEntryId(updated.id)
          if (!leaving.current) writeDiaryUrl(updated.id, view, selectedDateKey, { replace: true })
        }
      }
      allEntriesRevisionRef.current += 1
      if (copied) {
        blankDraftIdsRef.current.delete(entryId)
        setRecovered(updated)
        const replace = (rows: DiaryEntry[]) => [updated, ...rows.filter(row => row.id !== entryId && row.id !== updated.id)]
        setRows(replace)
        setAllEntries(replace)
        setRangeRevision(value => value + 1)
        const revision = allEntriesRevisionRef.current
        void diaryRepo.listActive().then(rows => {
          if (!mounted.current || allEntriesRevisionRef.current !== revision) return
          setAllEntries(rows)
          const original = rows.find(row => row.id === entryId)
          if (original) notifyEditorCommit({ kind: 'diary', record: original })
        }).catch(() => setSaveError('failed'))
      } else {
        const replace = (rows: DiaryEntry[]) => rows.map(row => row.id === updated.id ? updated : row)
        setRows(replace)
        setAllEntries(replace)
      }
      if (!inflightWrites.current.size && !unsavedDiaryEdits.list().length) setSaveError(null)
    }).catch(() => {
      if (inflightWrites.current.get(entryId) !== write) return
      const backedUp = unsavedDiaryEdits.stash(write)
      if (!backedUp && imageSave.current && selectedEntryRef.current?.id === entryId) {
        // Large images may exceed both the journal and database quota. Keep
        // the only remaining copy mounted until a write actually succeeds.
        unprotectedEntry.current = entryId
        setBlockedImage(true)
      }
      setSaveError(backedUp ? 'backup' : 'failed')
    }).finally(() => {
      if (entryWritesRef.current.get(entryId) === promise) entryWritesRef.current.delete(entryId)
    })
  }, [onSaving, selectedDateKey, view, writeDiaryUrl])

  const retryImageSave = async () => {
    flushEditorRef.current?.()
    const id = unprotectedEntry.current
    const edit = id && inflightWrites.current.get(id)
    if (!edit) return
    setRetrying(true)
    if (!entryWritesRef.current.has(id)) persistEdit(edit)
    await entryWritesRef.current.get(id)?.catch(() => undefined)
    setRetrying(false)
  }

  const handleEditorChange = useCallback((visibleEntry: DiaryEntry, next: DiaryEditorValue) => {
    const entryId = visibleEntry.id
    if (selectedEntryRef.current?.id === entryId) setEditorValue(next)
    const previous = inflightWrites.current.get(entryId)
    const displayed = selectedEntryRef.current?.id === entryId ? selectedEntryRef.current : visibleEntry
    const guard: DiaryEditGuard = {
      base: previous?.patch.guard?.base ?? displayed, owner,
      draftId: previous && !replayed.current.has(previous) ? previous.patch.guard?.draftId ?? createId() : createId(),
      copyId: 'diary-copy-' + createId(),
      unverified: previous ? previous.patch.guard?.unverified ?? !previous.patch.guard : false,
    }
    const write = { id: entryId, patch: { ...next, guard }, at: Math.max(Date.now(), (previous?.at ?? 0) + 1) }
    inflightWrites.current.set(entryId, write)
    unsavedDiaryEdits.stash(write)
    persistEdit(write, previous)
  }, [owner, persistEdit])

  useEffect(() => onPrepareAppUpdate(async () => {
    while (imageSave.current) {
      if (!await imageSave.current) throw new Error('Diary image paste failed')
    }
    flushEditorRef.current?.()
    // Retry settled failures from this editor without asking the user to
    // type again. A failed replay may still be owned by a different tab.
    for (const edit of inflightWrites.current.values()) {
      if (!entryWritesRef.current.has(edit.id) && !replayed.current.has(edit)) persistEdit(edit)
    }
    await Promise.all(entryWritesRef.current.values())
    if (inflightWrites.current.size) throw new Error('Diary draft not saved on this device')
  }), [persistEdit])

  const captureWeatherSnapshot = (): DiaryWeatherSnapshot | null => {
    const ws = getWeatherSnapshot()
    if (ws.status !== 'ready' || !ws.data?.days?.length) return null
    const today_weather = ws.data.days[0]
    if (!today_weather) return null
    return {
      weatherCode: String(today_weather.weatherCode),
      condition: today_weather.condition,
      temperatureMin: today_weather.tempMin,
      temperatureMax: today_weather.tempMax,
      locationName: ws.data.location?.name ?? undefined,
      capturedAt: Date.now(),
    }
  }

  const handleNewEntry = useCallback(async () => {
    const request = ++selectionRequestRef.current
    try {
      if (!await flushSave(true) || !mounted.current || request !== selectionRequestRef.current) return
      const now = Date.now()
      const weatherSnapshot = captureWeatherSnapshot()
      const newEntry = await diaryRepo.add({
        dateKey: selectedDateKey,
        entryAt: now,
        contentMd: '',
        contentJson: null,
        tags: [],
        weatherSnapshot,
        deletedAt: null,
        expiredAt: null,
      })
      if (!mounted.current || request !== selectionRequestRef.current) {
        // Navigation won the race. The repository also checks owner and content.
        if (await diaryRepo.discardIfBlank(newEntry.id, owner) && mounted.current) {
          allEntriesRevisionRef.current += 1
          setAllEntries(prev => prev.filter(entry => entry.id !== newEntry.id))
          setRangeRevision(value => value + 1)
        }
        return
      }
      allEntriesRevisionRef.current += 1
      setRows((prev) => [newEntry, ...prev.filter(entry => entry.id !== newEntry.id)])
      setAllEntries((prev) => [newEntry, ...prev.filter(entry => entry.id !== newEntry.id)])
      setRangeRevision((current) => current + 1)
      blankDraftIdsRef.current.add(newEntry.id)
      selectedEntryRef.current = newEntry
      setSelectedId(newEntry.id)
      writeDiaryUrl(newEntry.id, view, selectedDateKey)
      setFocusEntryId(newEntry.id)
      setEditorValue({ contentMd: '', contentJson: null })
    } catch {
      if (mounted.current) setSaveError('failed')
    }
  }, [selectedDateKey, flushSave, owner, view, writeDiaryUrl])

  const handleDeleteEntry = useCallback(async (id: string) => {
    const wasSelected = id === selectedIdRef.current
    if (wasSelected) {
      if (!await flushSave()) return
    } else await entryWritesRef.current.get(id)?.catch(() => undefined)
    // A failed save must not be replaced by a deletion. If the edit
    // just split, it no longer belongs to the row that was clicked.
    if (inflightWrites.current.has(id)) return
    if (wasSelected && selectedEntryRef.current?.id !== id) return
    blankDraftIdsRef.current.delete(id)
    if (id === selectedIdRef.current) {
      selectedEntryRef.current = null
      setSelectedId(null)
      writeDiaryUrl(null, view, selectedDateKey, { replace: true })
      setEditorValue({ contentMd: '', contentJson: null })
    }
    await diaryRepo.softDeleteById(id)
    setRecovered(entry => entry?.id === id ? null : entry)
    allEntriesRevisionRef.current += 1
    setRows((prev) => prev.filter((e) => e.id !== id))
    setAllEntries((prev) => prev.filter((e) => e.id !== id))
    setRangeRevision((current) => current + 1)
  }, [flushSave, selectedDateKey, view, writeDiaryUrl])

  // Flush on unmount
  useEffect(() => () => { void flushSave() }, [flushSave])

  // Leaving the page with a blank "new entry" still open: drop it like switching away does.
  // Checked a moment later against storage, after the editor's own unmount flush has landed.
  useEffect(() => () => {
    const id = selectedIdRef.current
    if (!id || !blankDraftIdsRef.current.has(id)) return
    window.setTimeout(() => {
      if (!inflightWrites.current.has(id)) void diaryRepo.discardIfBlank(id, owner).catch(() => undefined)
    }, 1000)
  }, [owner])

  // Stats
  const stats = useMemo(() => {
    // A blank entry (just created, nothing written yet) is not a diary day.
    const active = allEntries.filter((e) => !e.deletedAt && e.contentMd.trim())
    const weekStart = startOfWeek(today)
    const weekEnd = endOfWeek(today)
    return {
      total: active.length,
      streak: calcStreak(active, today),
      thisWeek: active.filter((e) => e.dateKey >= weekStart && e.dateKey <= weekEnd).length,
    }
  }, [allEntries, today])

  const selectedEntry = useMemo(() => entries.find((e) => e.id === selectedId) ?? null, [entries, selectedId])
  const selectedEntryId = selectedEntry?.id ?? null

  useEffect(() => {
    if (selectedEntryId) rememberCurrentUserRecentCommandTarget({ kind: 'diary', id: selectedEntryId })
  }, [selectedEntryId])

  const leaveEntry = async (nextView: ViewMode, nextDate: string, preferredDay?: number, focus?: HTMLButtonElement | null) => {
    if (imageSave.current || unprotectedEntry.current) {
      const request = ++selectionRequestRef.current
      if (!await flushSave(true) || request !== selectionRequestRef.current || !mounted.current) return
    } else {
      // Period navigation remains synchronous when there is no file to read.
      void flushSave()
    }
    selectedEntryRef.current = null
    setSelectedId(null)
    setView(nextView)
    setSelectedDateKey(nextDate)
    writeDiaryUrl(null, nextView, nextDate, { preferredDay })
    if (focus) window.requestAnimationFrame(() => focus.focus({ preventScroll: true }))
  }

  const changePeriod = (dir: -1 | 1) => {
    const preferredDay = preferredMonthDay(selectedDateKey, searchParams)
    void leaveEntry(view, navigatePeriod(selectedDateKey, view, dir, preferredDay), preferredDay)
  }

  const isAtToday = selectedDateKey >= today && view === 'day'

  const diaryMoment = useMemo(() => getDiaryMoment(), [])

  // On today's page, what you wrote this day last month, as a door back to it.
  const monthAgoEntry = useMemo(
    () => (view === 'day' && selectedDateKey === today ? pickMonthAgoEntry(allEntries, today) : null),
    [allEntries, selectedDateKey, today, view],
  )

  const periodDays = useMemo(() => {
    const days = new Map<string, DiaryEntry[]>()
    for (const entry of entries) {
      const list = days.get(entry.dateKey) ?? []
      list.push(entry)
      days.set(entry.dateKey, list)
    }
    return days
  }, [entries])
  const periodTitle = () => {
    const region = language === 'zh' ? 'zh-CN' : 'en-US'
    if (view === 'week') {
      const format = new Intl.DateTimeFormat(region, { month: 'short', day: 'numeric' })
      return format.formatRange(
        new Date(`${startOfWeek(selectedDateKey)}T12:00:00`),
        new Date(`${endOfWeek(selectedDateKey)}T12:00:00`),
      )
    }
    return new Date(`${selectedDateKey}T12:00:00`).toLocaleDateString(region, { year: 'numeric', month: 'long' })
  }
  const periodSummary = view === 'day' || !rangeReady || rangeFailed ? null : (
    <section className="diary-period-overview">
      <h3>{periodTitle()}</h3>
      <p>{language === 'zh' ? `${entries.length} 篇日记 · 记录了 ${periodDays.size} 天`
        : `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'} · ${periodDays.size} ${periodDays.size === 1 ? 'day' : 'days'} of writing`}</p>
      <div className="diary-period-calendar">
        {Array.from({ length: 7 }, (_, index) => (
          <span key={index}>{new Date(2024, 0, index + 1).toLocaleDateString(language === 'zh' ? 'zh-CN' : 'en-US', { weekday: 'short' })}</span>
        ))}
        {Array.from({ length: view === 'week' ? 7 : Number(endOfMonth(selectedDateKey).slice(-2)) }, (_, index) => {
          const key = addDays(view === 'week' ? startOfWeek(selectedDateKey) : startOfMonth(selectedDateKey), index)
          const date = new Date(`${key}T12:00:00`)
          const day = periodDays.get(key)
          const label = formatHeadlineDate(key, locale)
          return (
            <button key={key} type="button" disabled={!day} aria-current={key === today ? 'date' : undefined}
              style={index === 0 ? { gridColumnStart: (date.getDay() + 6) % 7 + 1 } : undefined}
              aria-label={day ? `${label} · ${day.length} ${language === 'zh' ? '篇日记' : day.length === 1 ? 'entry' : 'entries'}` : label}
              onClick={() => { if (day) void selectEntry(day[0]) }}>
              {date.getDate()}
            </button>
          )
        })}
      </div>
      {entries.length > 0 && (
        <button className="diary-period-recent" type="button" onClick={() => void selectEntry(entries[0])}>
          {language === 'zh' ? '打开最近一篇' : 'Open latest entry'} <ChevronRight size={15} />
        </button>
      )}
    </section>
  )

  const topStats = [
    { label: t('diary.streak'), value: language === 'zh' ? `${stats.streak} 天` : `${stats.streak}d` },
    { label: t('diary.entriesLabel'), value: `${stats.total}` },
    { label: t('diary.thisWeek'), value: `${stats.thisWeek}` },
  ]

  return (
    <div className="diary-page flex h-full flex-col overflow-hidden" data-diary-font={diaryFont} data-entry-open={!!selectedEntry}>
      <div className="diary-page__atmosphere" aria-hidden="true" />
      {blockedImage ? <div role="alert" className="diary-page__recovery fg-reveal">
        <span>{language === 'zh' ? '图片和正文尚未保存。请保持页面打开，腾出本机空间后重试。' : 'Your photo and text are unsaved. Keep this page open, free up device storage and try again.'}</span>
        <button type="button" className="fg-action" aria-busy={retrying} disabled={retrying} onClick={retryImageSave}>{t('error.retry')}</button>
      </div> : saveError && <p role="alert" className="relative px-5 py-2 text-sm">
        {saveError === 'backup'
          ? (language === 'zh' ? '日记保存失败，已保留本机草稿。重新打开日记时会重试。' : 'Diary save failed. A local draft will be retried when you reopen Diary.')
          : (language === 'zh' ? '日记读写失败，请保持页面打开并复制未保存的内容。' : 'Diary storage is unavailable. Keep this page open and copy any unsaved text.')}
      </p>}
      {recovered && <div role="status" className="diary-page__recovery fg-reveal">
        <span>{language === 'zh' ? '原文有变，已另存副本。' : 'The original entry changed. Your edit was saved separately.'}</span>
        {selectedId !== recovered.id && <button type="button" onClick={() => {
          setSearchParams(new URLSearchParams({ entry: recovered.id, view: 'day', date: recovered.dateKey }))
        }}>{language === 'zh' ? '打开副本' : 'Open copy'}</button>}
        <button type="button" aria-label={language === 'zh' ? '关闭提示' : 'Dismiss'} onClick={event => {
          setRecovered(null)
          if (event.detail === 0) {
            restoreEditorFocus(document.querySelector<HTMLElement>('.diary-page .ProseMirror') ?? document.querySelector<HTMLButtonElement>('.diary-page__new'))
          }
        }}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>}
      {rangeFailed && (
        <div role="alert" className="diary-page__recovery fg-reveal">
          <span>{language === 'zh' ? '这个时段的日记没能加载。' : 'Could not load entries for this period.'}</span>
          <button type="button" onClick={() => {
            setRangeResult(null)
            setRangeRevision(value => value + 1)
          }}>{t('error.retry')}</button>
        </div>
      )}
      {/* Header */}
      <header className="diary-page__header z-10 shrink-0 bg-transparent px-4 py-5 md:px-6 md:py-6">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:gap-8">
            <div className="space-y-2 pl-2 md:pl-4">
              <h2 className="diary-page__title text-foreground">{t('diary.title')}</h2>
            </div>
            <div className="diary-page__view-switch" role="tablist" aria-label={t('diary.views')} onKeyDown={navigateTabs}>
              <ActiveIndicator selector={SELECTED_TAB} />
              {(['day', 'week', 'month'] as ViewMode[]).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  tabIndex={view === v ? 0 : -1}
                  className="diary-page__view-tab"
                  onClick={() => {
                    if (view === v && !selectedId) return
                    void leaveEntry(v, selectedDateKey)
                  }}
                >
                  {t(`diary.view.${v}` as const)}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between xl:justify-end">
            <div className="diary-page__stats">
              {topStats.map((item) => (
                <div key={item.label} className="diary-stat">
                  <p className="diary-page__microcopy text-meta font-semibold uppercase tracking-[var(--tracking-caps)] text-muted-foreground">{item.label}</p>
                  <p className="diary-page__numeric text-sm font-semibold leading-none text-[color:var(--text-primary)]">{item.value}</p>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-end">
              <button
                type="button"
                className="diary-page__new"
                disabled={resolvingEntry}
                onClick={handleNewEntry}
              >
                <Plus size={15} />
                {t('diary.newEntry')}
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Body */}
      <div className="diary-page__body flex min-h-0 flex-1 flex-col overflow-hidden xl:flex-row">
        {/* Left: Timeline */}
        <section className="diary-page__rail flex h-[22rem] shrink-0 flex-col overflow-hidden bg-transparent xl:h-auto xl:w-[24rem]">
          {/* Date nav */}
          <div className="shrink-0 px-4 py-4 md:px-5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => changePeriod(-1)}
                className="rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                aria-label={t('diary.prevPeriod')}
              >
                <ChevronLeft size={16} />
              </button>
              <DiaryPeriodLabel view={view} from={from} to={to} today={today} />
              <button
                type="button"
                onClick={() => changePeriod(1)}
                disabled={isAtToday}
                className="rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
                aria-label={t('diary.nextPeriod')}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>

          {monthAgoEntry ? (
            <button
              type="button"
              className="diary-page__look-back"
              onClick={() => setSearchParams(new URLSearchParams({ view: 'day', date: monthAgoEntry.dateKey, entry: monthAgoEntry.id }))}
            >
              <span className="diary-page__look-back-label">{t('diary.monthAgo')}</span>
              <span className="diary-page__look-back-text">{markdownToPreview(diaryDisplayText(monthAgoEntry.contentMd)).slice(0, 60)}</span>
            </button>
          ) : null}

          {/* Timeline */}
          <div className="flex-1 overflow-y-auto px-3 py-4 md:px-4">
            {periodSummary && <div className="diary-period-mobile">{periodSummary}</div>}
            {!rangeReady && (
              <p role="status" className="px-2 py-6 text-ui text-ink-3">
                {language === 'zh' ? '正在加载日记…' : 'Loading entries…'}
              </p>
            )}
            {rangeReady && !rangeFailed && !entries.length && (
              <p className="px-2 py-6 text-ui text-ink-3">{t('diary.noEntriesPeriod')}</p>
            )}
            {entries.length > 0 && (
              <div className="relative">
                {entries.map((entry, idx) => {
                  const isSelected = entry.id === selectedId
                  const wordCount = calcWordCount(entry.contentMd)
                  const weatherIconMeta = entry.weatherSnapshot
                    ? getWeatherIconMeta(Number(entry.weatherSnapshot.weatherCode || 0))
                    : null
                  const weatherLabel = entry.weatherSnapshot
                    ? getLocalizedWeatherLabel(
                      Number(entry.weatherSnapshot.weatherCode || 0),
                      entry.weatherSnapshot.condition,
                      locale,
                    )
                    : ''
                  const preview = markdownToPreview(diaryDisplayText(entry.contentMd)).slice(0, 100)
                    || (/!\[[^\]\n]*\]\([^)]+\)/.test(entry.contentMd) ? t('notes.infoPanel.images') : '')
                  return (
                    <Fragment key={entry.id}>
                    {view !== 'day' && entries[idx - 1]?.dateKey !== entry.dateKey && (
                      <h3 className="diary-period-day">{formatHeadlineDate(entry.dateKey, locale)}</h3>
                    )}
                    <div className="group flex gap-3">
                      {/* Timeline indicator */}
                      <div className="diary-page__timeline-node flex w-5 shrink-0 flex-col items-center pt-3">
                        {/* Written entries are ink nodes; the open one is the pen with a
                            wash ring. The spine is pencil (DESIGN.md › Timelines). */}
                        <div className="flex h-4 w-4 shrink-0 items-center justify-center">
                          <div className={cn(
                            'shrink-0 rounded-full transition-colors',
                            isSelected
                              ? 'h-2.5 w-2.5 bg-[var(--accent)] shadow-[0_0_0_4px_var(--accent-wash)]'
                              : 'h-2 w-2 bg-[var(--ink-2)] group-hover:bg-[var(--ink-1)]',
                          )} />
                        </div>
                        {idx < entries.length - 1 && (
                          <div className="my-1 min-h-[1rem] w-0 flex-1 border-l-[1.5px] border-dashed border-pencil-line" />
                        )}
                      </div>

                      {/* Card */}
                      <div className={cn(
                        'relative mb-3 flex-1 rounded-[var(--radius-lg)] border transition-all',
                        isSelected
                          ? 'diary-page__entry-card diary-page__entry-card--active border-rule-strong bg-paper-raised shadow-[var(--elev-1)]'
                          : 'diary-page__entry-card border-transparent bg-paper-sunken shadow-none hover:bg-paper-raised hover:shadow-[var(--elev-1)]',
                      )}>
                        <button
                          type="button"
                          className="diary-entry-preview w-full px-4 py-3.5 text-left"
                          data-entry-id={entry.id}
                          onClick={() => void selectEntry(entry)}
                        >
                          <div className="mb-2 flex items-center gap-2">
                            <span className={cn(
                              'diary-page__microcopy diary-page__numeric text-meta font-semibold uppercase tracking-[var(--tracking-caps)]',
                              isSelected ? 'text-[color:var(--text-primary)]' : 'text-muted-foreground',
                            )}>
                              {formatTime(entry.entryAt)}
                            </span>
                            <span className="diary-page__numeric text-meta text-muted-foreground">{wordCount} {t('diary.wordsShort')}</span>
                            {entry.weatherSnapshot && (
                              <span className="diary-page__timeline-weather max-w-[140px] truncate text-meta text-muted-foreground">
                                {weatherIconMeta && (
                                  <span className={`weather-icon ${weatherIconMeta.className}`} aria-hidden="true">
                                    <weatherIconMeta.Icon size={12} strokeWidth={2} />
                                  </span>
                                )}
                                <span className="truncate">
                                  {weatherLabel}
                                </span>
                                {entry.weatherSnapshot.temperatureMax != null
                                  ? ` ${Math.round(entry.weatherSnapshot.temperatureMax)}°`
                                  : ''}
                              </span>
                            )}
                          </div>
                          {preview ? (
                            <p className={cn(
                              'diary-page__timeline-preview line-clamp-2 text-sm leading-6',
                              isSelected ? 'text-foreground' : 'text-muted-foreground',
                            )}>
                              {preview}
                            </p>
                          ) : (
                            <p className="diary-page__timeline-preview text-sm italic text-muted-foreground/75">{t('diary.emptyEntry')}</p>
                          )}
                        </button>
                        <button
                          type="button"
                          className="absolute right-2 top-2 rounded-md p-1 text-muted-foreground opacity-0 transition-all hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100"
                          onClick={(e) => { e.stopPropagation(); void handleDeleteEntry(entry.id) }}
                          aria-label={t('diary.deleteEntry')}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    </Fragment>
                  )
                })}
              </div>
            )}
          </div>

        </section>

        {/* Right: Editor */}
        <main className="diary-page__editor-pane flex-1 overflow-hidden">
          {selectedEntry ? (
            <>
              {/* Metadata bar */}
              <div className="diary-page__meta-bar shrink-0 bg-transparent py-4">
                <button
                  className="diary-page__back"
                  type="button"
                  aria-label={t('diary.back')}
                  onClick={() => {
                    const entryButton = document.querySelector<HTMLButtonElement>(
                      `.diary-page__rail [data-entry-id="${CSS.escape(selectedEntry.id)}"]`,
                    )
                    void leaveEntry(view, selectedDateKey, undefined, entryButton)
                  }}
                >
                  <ChevronLeft size={20} />
                </button>
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex flex-wrap items-start gap-3 md:gap-4">
                    <div className="diary-page__meta-hero">
                      <p className="diary-page__meta-date text-foreground">{formatHeadlineDate(selectedEntry.dateKey, locale)}</p>
                      <div className="diary-page__meta-subline">
                        <span className="diary-page__meta-time diary-page__numeric">{formatTime(selectedEntry.entryAt)}</span>
                        <span className="diary-page__word-count diary-page__numeric">{calcWordCount(editorValue.contentMd)} {t('diary.words')}</span>
                        {selectedEntry.weatherSnapshot?.locationName ? (
                          <span className="diary-page__meta-location">
                            <span className="diary-page__meta-location-dot" aria-hidden="true" />
                            <span>{selectedEntry.weatherSnapshot.locationName}</span>
                          </span>
                        ) : null}
                        {selectedEntry.weatherSnapshot ? (
                          <span className="diary-page__meta-weather">
                            {(() => {
                              const weatherCode = Number(selectedEntry.weatherSnapshot.weatherCode || 0)
                              const metaIcon = getWeatherIconMeta(weatherCode)
                              return (
                                <>
                                  <span className={`weather-icon ${metaIcon.className}`} aria-hidden="true">
                                    <metaIcon.Icon size={13} strokeWidth={2} />
                                  </span>
                                  <span>
                                    {getLocalizedWeatherLabel(
                                      weatherCode,
                                      selectedEntry.weatherSnapshot.condition,
                                      locale,
                                    )}
                                    {selectedEntry.weatherSnapshot.temperatureMax != null
                                      ? `, ${Math.round(selectedEntry.weatherSnapshot.temperatureMax)}°`
                                      : ''}
                                  </span>
                                </>
                              )
                            })()}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  <div className="diary-entry-actions">
                    <Popover>
                      <PopoverTrigger asChild>
                        <button type="button" aria-label={language === 'zh' ? '更多操作' : 'More actions'}>
                          <Ellipsis size={18} />
                        </button>
                      </PopoverTrigger>
                      <PopoverContent align="end" className="w-auto p-1">
                        <button type="button" className="flex items-center gap-2 rounded-md px-3 py-2 text-destructive hover:bg-destructive/10"
                          onClick={() => void handleDeleteEntry(selectedEntry.id)}>
                          <Trash2 size={15} />{t('diary.deleteEntry')}
                        </button>
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>
              </div>

              {/* Editor */}
              <DiaryEditor
                key={selectedEntry.id}
                value={editorValue}
                flushRef={flushEditorRef}
                onImagePaste={handleImagePaste}
                placeholder={t('diary.pagePlaceholder')}
                onChange={(next) => handleEditorChange(selectedEntry, next)}
                copyFocus={copyFocus}
                autoFocusKey={selectedId === focusEntryId ? focusEntryId : null}
              />
            </>
          ) : periodSummary ? (
            <div className="diary-period-desktop">{periodSummary}</div>
          ) : (
            // Centred: one drawing, one serif line, one sentence, one action (DESIGN.md › Empty states).
            <div className="diary-page__empty-state flex flex-1 flex-col items-center justify-center gap-2 px-12 pb-16 text-center">
              <Doodle name="reading-side" className="mb-1.5" />
              <p className="diary-page__empty-whisper">{t(diaryMoment.noteKey)}</p>
              <p className="diary-page__empty-copy">{t('diary.selectOrCreate')}</p>
              <button
                type="button"
                className="diary-page__secondary-cta mt-2"
                disabled={resolvingEntry}
                onClick={handleNewEntry}
              >
                <Plus size={14} />
                {rangeReady && !rangeFailed && entries.length === 0 ? t('diary.writeFirstEntry') : t('diary.newEntry')}
              </button>
            </div>
          )}
        </main>
      </div>
    </div>
  )
}

export default DiaryPage
