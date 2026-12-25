import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useIsLoggedIn } from '../../../store/auth'
import { Calendar, Check, ChevronDown, Cloud, Flag, ImagePlus, Palette, RefreshCcw, Search, Tag, Trash2, User } from 'lucide-react'
import Avatar from '../../../shared/ui/Avatar'
import { nextAvatarSeed } from '../../../shared/avatars/dicebearAvatar'
import { uploadAvatar } from '../../../shared/avatars/avatarStorage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Dialog as FormDialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { projectDraft, projectPayload, projectSaveQueue, type ProjectFormPayload, type SaveProjectChanges } from '../domain/projectForm'
import Dialog from '../../../shared/ui/Dialog'
import type { LifePerson, ProjectItem, ProjectPerson, TaskItem, TaskStatus } from '../../../data/models/types'
import { peopleRepo } from '../../../data/repositories/peopleRepo'
import { PROJECT_COLORS } from '../../../shared/design/tokens'
import { useProjectsI18n } from '../projectsI18n'
import { usePreferences } from '../../../shared/prefs/usePreferences'
import { useToast } from '../../../shared/ui/toast/toast'
import { useVisibleInterval } from '../../../shared/hooks/usePageActivity'

type ProjectFormDialogProps = {
  open: boolean
  people: ProjectPerson[]
  onClose: () => void
} & (
  | { project: ProjectItem; onAutoSave: SaveProjectChanges; onSubmit?: never }
  | { project?: never; onAutoSave?: never; onSubmit: (payload: ProjectFormPayload) => Promise<void> }
)

type PersonFormProps = {
  saving: boolean
  person?: ProjectPerson | null
  onClose: () => void
  onSubmit: (payload: {
    name: string
    roleType: ProjectPerson['roleType']
    phone?: string
    email?: string
    note?: string
    avatarBlobHash?: string
    avatarSyncHash?: string
    avatarSeed?: string
  }) => Promise<void> | void
}

const inputClassName = 'h-11 rounded-2xl border-[color-mix(in_srgb,var(--text-primary)_12%,transparent)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-none'
const textareaClassName = 'min-h-[112px] rounded-3xl border-[color-mix(in_srgb,var(--text-primary)_12%,transparent)] bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-none'

const GROUP_COLORS: Record<string, string> = {
  Family: '#f59e0b',
  Friends: '#10b981',
  Work: '#3b82f6',
  Community: '#8b5cf6',
  Other: '#9ca3af',
}

type ProjectStatus = NonNullable<ProjectItem['status']>
type ProjectPriority = NonNullable<ProjectItem['priority']>

const STATUS_COLORS: Record<ProjectStatus, string> = {
  planning: '#B0AAA1',
  active: '#4F8A5E',
  blocked: '#B5361B',
  done: 'var(--text-primary)',
  archived: '#8A8478',
}

const PRIORITY_LEVEL: Record<ProjectPriority, number> = {
  high: 3,
  medium: 2,
  low: 1,
}

const PRIORITY_COLORS: Record<ProjectPriority, string> = {
  high: '#B5361B',
  medium: '#C58C2E',
  low: '#6E8A4F',
}

const toISODate = (d: Date) => {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

const formatShortDate = (iso: string, locale: string) => {
  if (!iso) return ''
  const d = new Date(iso + 'T00:00:00')
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString(locale, {
    year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

const computeDatePresets = () => {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1)
  const weekend = new Date(today)
  const dow = weekend.getDay() // 0=Sun..6=Sat
  const daysToSat = (6 - dow + 7) % 7 || 7
  weekend.setDate(weekend.getDate() + daysToSat)
  const nextMonday = new Date(today)
  const daysToMon = (8 - dow) % 7 || 7
  nextMonday.setDate(nextMonday.getDate() + daysToMon)
  const in30 = new Date(today); in30.setDate(in30.getDate() + 30)
  return { today, tomorrow, weekend, nextMonday, in30 }
}

const initialsFromName = (name: string) => {
  const parts = name.trim().split(/\s+/)
  if (parts.length === 0) return '·'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export const ProjectFormDialog = ({ open, project, people, onClose, onAutoSave, onSubmit }: ProjectFormDialogProps) => {
  const i18n = useProjectsI18n()
  const toast = useToast()
  const [draft, setDraft] = useState(() => projectDraft(project))
  const { title, goal, description, color, status, priority, ownerId, startDate, dueDate, nextAction, riskSummary } = draft
  const [dirty, setDirty] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [closingAction, setClosingAction] = useState<'save' | 'discard' | null>(null)
  const closing = closingAction !== null
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [titleError, setTitleError] = useState(false)
  const [ownerQuery, setOwnerQuery] = useState('')
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now())
  const [composing, setComposing] = useState(false)

  const titleRef = useRef<HTMLInputElement>(null)
  const submitRef = useRef<HTMLButtonElement>(null)
  const startRef = useRef<HTMLInputElement>(null)
  const descRef = useRef<HTMLTextAreaElement>(null)
  const titleWrapRef = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const saving = useRef(projectSaveQueue(draft))
  const closingRef = useRef(false)
  const drawerId = useId()

  const isEditMode = Boolean(onAutoSave)
  const invalidDates = Boolean(startDate && dueDate && Date.parse(startDate) > Date.parse(dueDate))
  const { language } = usePreferences()
  const locale = language === 'zh' ? 'zh-CN' : 'en-US'

  useEffect(() => {
    if (!open) {
      setClosingAction(null)
      return
    }
    const initial = projectDraft(project)
    saving.current = projectSaveQueue(initial)
    closingRef.current = false
    setDraft(initial)
    setDirty(false)
    setClosingAction(null)
    setSaveFailed(false)
    setTitleError(false)
    setComposing(false)
    setOwnerQuery('')
    setSavedAt(null)
    setDrawerOpen(Boolean(project?.nextAction || project?.riskSummary))
  }, [open, project])

  const change = (patch: Partial<typeof draft>) => {
    if (closingRef.current) return
    setDraft(current => ({ ...current, ...patch }))
    setDirty(true)
    setSaveFailed(false)
    setSavedAt(null)
  }

  useEffect(() => {
    const el = descRef.current
    if (!el || !open) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(el.scrollHeight, 28)}px`
  }, [description, open])

  // Full page navigation can terminate IndexedDB writes. Only prompt while an
  // edit is pending, and leave an untouched form and new-project cancel alone.
  useEffect(() => {
    if (!open || !isEditMode || !dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [open, isEditMode, dirty])

  const canSave = open && isEditMode && dirty && !closing && !composing && !!title.trim() && !invalidDates && !saveFailed

  // The router can unmount this editor before a popstate listener runs.
  // Only flush on route exit, never on a rerender or an explicit discard.
  const saveOnLeave = useEffectEvent(() => {
    if (!canSave || !onAutoSave || closingRef.current) return
    void saving.current.save(draft, onAutoSave).catch(() => {
      toast.push({ variant: 'error', message: i18n.dialog.saveFailed })
    })
  })
  useEffect(() => {
    const path = window.location.pathname
    return () => {
      if (window.location.pathname !== path) saveOnLeave()
    }
  }, [])

  // Discard stale feedback if editing resumes while the write is in flight.
  useEffect(() => {
    if (!canSave || !onAutoSave) return
    let current = true
    const timer = window.setTimeout(() => {
      if (closingRef.current) return
      void saving.current.save(draft, onAutoSave).then(() => {
        if (!current) return
        setDirty(false)
        setSavedAt(Date.now())
      }, () => {
        if (current) setSaveFailed(true)
      })
    }, 400)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [canSave, onAutoSave, draft])

  useEffect(() => {
    if (saveFailed && !closing && document.activeElement === document.body) submitRef.current?.focus()
  }, [saveFailed, closing])

  useVisibleInterval(() => setNow(Date.now()), 1000, {
    enabled: open && isEditMode && Boolean(savedAt),
    runOnVisible: true,
  })

  const triggerTitleShake = useCallback(() => {
    setTitleError(true)
    const el = titleWrapRef.current
    if (el) {
      el.classList.remove('pd-shake')
      // force reflow to restart animation
      void el.offsetWidth
      el.classList.add('pd-shake')
    }
    titleRef.current?.focus()
  }, [])

  const finish = async (discard = false) => {
    if (closingRef.current || !open) return
    if (!discard && !title.trim()) {
      triggerTitleShake()
      return
    }
    if (!discard && invalidDates) {
      startRef.current?.focus()
      return
    }
    closingRef.current = true
    setClosingAction(discard ? 'discard' : 'save')
    try {
      if (discard) await saving.current.settle()
      else if (onAutoSave) await saving.current.save(draft, onAutoSave)
      else await onSubmit(projectPayload(draft))
      onClose()
    } catch {
      setSaveFailed(true)
      closingRef.current = false
      setClosingAction(null)
    }
  }

  const dismiss = () => {
    if (!isEditMode) {
      if (!closingRef.current) onClose()
    } else {
      void finish()
    }
  }

  const handleRootKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229
      || !event.currentTarget.contains(event.target as Node)) return
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault()
      void finish()
    }
  }

  const revealDrawerField = () => {
    const field = document.activeElement
    if (field?.closest('.pd-drawer__inner')) {
      field.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    }
  }

  const focusNext = (current: HTMLElement | null) => {
    if (!current) return
    const focusables = current.closest('.pd-v2')?.querySelectorAll<HTMLElement>('input, textarea, button, [tabindex]:not([tabindex="-1"])')
    if (!focusables) return
    const arr = Array.from(focusables).filter((el) => !el.closest('[inert]') && !el.hasAttribute('disabled') && el.tabIndex !== -1)
    const idx = arr.indexOf(current)
    if (idx >= 0 && idx < arr.length - 1) arr[idx + 1].focus()
  }

  const handleSingleLineEnter = (
    event: KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      event.preventDefault()
      focusNext(event.currentTarget)
    }
  }

  // Date presets
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const presets = useMemo(() => computeDatePresets(), [open])
  const duePresets = [
    [presets.today, i18n.dialog.dueQuickToday],
    [presets.tomorrow, i18n.dialog.dueQuickTomorrow],
    [presets.weekend, i18n.dialog.dueQuickWeekend],
    [presets.nextMonday, i18n.dialog.dueQuickNextWeek],
    [presets.in30, i18n.dialog.dueQuickIn30Days],
  ] as const

  // Owner filtering
  const filteredPeople = useMemo(() => {
    const q = ownerQuery.trim().toLowerCase()
    if (!q) return people
    return people.filter((p) => p.name.toLowerCase().includes(q))
  }, [people, ownerQuery])

  const ownerName = useMemo(() => {
    if (ownerId === 'unassigned') return null
    return people.find((p) => p.id === ownerId)?.name ?? null
  }, [people, ownerId])

  // Saved indicator text
  const savedLabel = useMemo(() => {
    if (!savedAt) return null
    const sec = Math.max(0, Math.round((now - savedAt) / 1000))
    if (sec < 2) return i18n.dialog.savedJustNow
    return i18n.t(i18n.dialog.savedAgo, { n: sec })
  }, [savedAt, now, i18n])

  const submitLabel = saveFailed ? i18n.dialog.retrySave : isEditMode ? i18n.dialog.done : i18n.dialog.createProject

  return (
    <FormDialog open={open} onOpenChange={next => { if (!next) dismiss() }}>
      <DialogContent
        aria-describedby={undefined}
        className="pd-v2-panel gap-0 p-0"
        closeLabel={i18n.dialog.closeForm}
        onOpenAutoFocus={event => {
          event.preventDefault()
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          titleRef.current?.focus({ preventScroll: true })
          titleRef.current?.select()
        }}
        onCloseAutoFocus={event => {
          event.preventDefault()
          const trigger = opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>('.pj-header .pj-new-btn')
          trigger?.focus({ preventScroll: true })
        }}
        onEscapeKeyDown={event => {
          if (event.isComposing || event.keyCode === 229) event.preventDefault()
        }}
      >
        <div
          className="pd-v2"
          aria-busy={closing}
          onKeyDown={handleRootKeyDown}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          style={{ ['--pd-accent' as string]: color }}
        >
          <div className="pd-v2__header">
            <p className="project-dialog__eyebrow">{i18n.dialog.projectEyebrow}</p>
            <DialogTitle className="project-dialog__title">{project ? i18n.dialog.editProject : i18n.dialog.newProject}</DialogTitle>
          </div>

          <div className="pd-v2__scroll" inert={closing}>
            <div className="pd-v2__hero">
              <div className="pd-v2__title-wrap" ref={titleWrapRef}>
                <input
                  ref={titleRef}
                  className="pd-v2__title-input"
                  value={title}
                  onChange={(e) => { change({ title: e.target.value }); if (titleError) setTitleError(false) }}
                  onKeyDown={handleSingleLineEnter}
                  placeholder={i18n.dialog.titlePlaceholderHero}
                  aria-label={i18n.dialog.fieldTitle}
                  aria-invalid={titleError}
                  maxLength={120}
                  autoComplete="off"
                />
                <span className="pd-v2__title-underline" />
              </div>
              {titleError ? (
                <p className="pd-v2__hint" role="alert">{i18n.dialog.titleRequiredHint}</p>
              ) : null}

              <label className="project-field-label" htmlFor="project-goal">{i18n.dialog.fieldGoal}</label>
              <input id="project-goal"
                className="pd-v2__goal-input"
                value={goal}
                onChange={(e) => change({ goal: e.target.value })}
                onKeyDown={handleSingleLineEnter}
                placeholder={i18n.dialog.goalPlaceholderShort}
                aria-label={i18n.dialog.fieldGoal}
                autoComplete="off"
              />

              <label className="project-field-label" htmlFor="project-outcome">{language === 'zh' ? '成功标准与说明' : 'Success criteria and notes'}</label>
              <textarea id="project-outcome"
                ref={descRef}
                className="pd-v2__desc-input"
                value={description}
                onChange={(e) => change({ description: e.target.value })}
                placeholder={i18n.dialog.descriptionPlaceholderShort}
                aria-label={i18n.dialog.fieldDescription}
                rows={1}
              />
            </div>

            <div className="pd-v2__pills" role="toolbar" aria-label={i18n.dialog.sectionBasic}>
              <div className="project-range">
                <span className="pd-drawer__label">{i18n.dialog.pillStart}</span>
                <input
                  ref={startRef}
                  type="date" aria-label={i18n.dialog.pillStart}
                  aria-invalid={invalidDates}
                  className="pd-drawer__input"
                  value={startDate}
                  onChange={(e) => change({ startDate: e.target.value })}
                  max={dueDate || undefined}
                />
              </div>
              {/* Due date pill */}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="pd-pill"
                    data-active={dueDate ? 'true' : 'false'}
                    aria-label={i18n.dialog.pillDue}
                  >
                    <Calendar className="pd-pill__icon" size={13} />
                    <span>{dueDate ? formatShortDate(dueDate, locale) : i18n.dialog.pillDue}</span>
                    {dueDate ? (
                      <span
                        aria-hidden
                        className="pd-pill__clear"
                        onClick={(e) => { e.stopPropagation(); change({ dueDate: '' }) }}
                      >×</span>
                    ) : null}
                  </button>
                </PopoverTrigger>
                <PopoverContent className="pd-popover" align="start" sideOffset={6} collisionPadding={10}>
                  <div className="pd-popover__title">{i18n.dialog.pillDue}</div>
                  <div className="pd-date-presets">
                    {duePresets.map(([day, label]) => {
                      const iso = toISODate(day)
                      return (
                        <button
                          key={label}
                          type="button"
                          className="pd-date-preset"
                          disabled={Boolean(startDate && Date.parse(iso) < Date.parse(startDate))}
                          onClick={() => change({ dueDate: iso })}
                        >
                          <span className="pd-date-preset__label">{label}</span>
                          <span className="pd-date-preset__date">{formatShortDate(iso, locale)}</span>
                        </button>
                      )
                    })}
                  </div>
                  <div className="pd-date-custom">
                    <input
                      type="date"
                      min={startDate || undefined}
                      aria-invalid={invalidDates}
                      value={dueDate}
                      onChange={(e) => change({ dueDate: e.target.value })}
                      aria-label={i18n.dialog.dueCustom}
                    />
                    {dueDate ? (
                      <button type="button" className="pd-date-clear" onClick={() => change({ dueDate: '' })}>
                        {i18n.dialog.dueClear}
                      </button>
                    ) : null}
                  </div>
                </PopoverContent>
              </Popover>

              {drawerOpen && (
                <>
                  {/* Status pill */}
                  <Popover>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className="pd-pill"
                        data-active={status !== 'planning' ? 'true' : 'false'}
                        aria-label={i18n.dialog.pillStatus}
                      >
                        <span className="pd-pill__dot" style={{ ['--pd-pill-dot' as string]: STATUS_COLORS[status] }} />
                        <span>{i18n.dialog[`status${status.charAt(0).toUpperCase()}${status.slice(1)}` as keyof typeof i18n.dialog] as string}</span>
                      </button>
                    </PopoverTrigger>
                    <PopoverContent className="pd-popover" align="start" sideOffset={6} collisionPadding={10}>
                      <div className="pd-popover__title">{i18n.dialog.pillStatus}</div>
                      {(['planning', 'active', 'blocked', 'done', 'archived'] as ProjectStatus[]).map((s) => (
                        <button
                          key={s}
                          type="button"
                          className="pd-popover__option"
                          data-selected={status === s}
                          onClick={() => change({ status: s })}
                        >
                          <span className="pd-popover__option-dot" style={{ background: STATUS_COLORS[s] }} />
                          <span>{i18n.dialog[`status${s.charAt(0).toUpperCase()}${s.slice(1)}` as keyof typeof i18n.dialog] as string}</span>
                          {status === s ? <Check className="pd-popover__check" size={14} /> : null}
                        </button>
                      ))}
                    </PopoverContent>
                  </Popover>

                  {/* Priority pill */}
                  <Popover>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className="pd-pill"
                        data-active={priority !== 'medium' ? 'true' : 'false'}
                        aria-label={i18n.dialog.pillPriority}
                        style={{ color: priority === 'medium' ? undefined : PRIORITY_COLORS[priority] }}
                      >
                        <Flag className="pd-pill__icon" size={13} />
                        <span className="pd-pill__priority-dots" aria-hidden>
                          <i data-dim={PRIORITY_LEVEL[priority] < 1} />
                          <i data-dim={PRIORITY_LEVEL[priority] < 2} />
                          <i data-dim={PRIORITY_LEVEL[priority] < 3} />
                        </span>
                        <span>
                          {priority === 'high' ? i18n.dialog.priorityHigh : priority === 'low' ? i18n.dialog.priorityLow : i18n.dialog.priorityMedium}
                        </span>
                      </button>
                    </PopoverTrigger>
                    <PopoverContent className="pd-popover" align="start" sideOffset={6} collisionPadding={10}>
                      <div className="pd-popover__title">{i18n.dialog.pillPriority}</div>
                      {(['high', 'medium', 'low'] as ProjectPriority[]).map((p) => (
                        <button
                          key={p}
                          type="button"
                          className="pd-popover__option"
                          data-selected={priority === p}
                          onClick={() => change({ priority: p })}
                        >
                          <span className="pd-popover__option-dot" style={{ background: PRIORITY_COLORS[p] }} />
                          <span>
                            {p === 'high' ? i18n.dialog.priorityHigh : p === 'low' ? i18n.dialog.priorityLow : i18n.dialog.priorityMedium}
                          </span>
                          {priority === p ? <Check className="pd-popover__check" size={14} /> : null}
                        </button>
                      ))}
                    </PopoverContent>
                  </Popover>
                </>
              )}
              {/* Owner pill */}
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="pd-pill"
                    data-active={ownerId !== 'unassigned' ? 'true' : 'false'}
                    aria-label={i18n.dialog.pillOwner}
                  >
                    {ownerName ? (
                      <span className="pd-owner-avatar" style={{ width: 18, height: 18, fontSize: 'var(--fs-meta)' }}>
                        {initialsFromName(ownerName)}
                      </span>
                    ) : (
                      <User className="pd-pill__icon" size={13} />
                    )}
                    <span>{ownerName ?? i18n.dialog.pillOwner}</span>
                    {ownerId !== 'unassigned' ? (
                      <span
                        aria-hidden
                        className="pd-pill__clear"
                        onClick={(e) => { e.stopPropagation(); change({ ownerId: 'unassigned' }) }}
                      >×</span>
                    ) : null}
                  </button>
                </PopoverTrigger>
                <PopoverContent className="pd-popover" align="start" sideOffset={6} collisionPadding={10}>
                  <div className="pd-popover__title">{i18n.dialog.pillOwner}</div>
                  {people.length > 4 ? (
                    <input
                      className="pd-owner-search"
                      placeholder={i18n.dialog.searchContacts}
                      value={ownerQuery}
                      onChange={(e) => setOwnerQuery(e.target.value)}
                    />
                  ) : null}
                  <div className="pd-owner-list">
                    <button
                      type="button"
                      className="pd-popover__option"
                      data-selected={ownerId === 'unassigned'}
                      onClick={() => change({ ownerId: 'unassigned' })}
                    >
                      <span className="pd-owner-avatar"><Tag size={11} /></span>
                      <span>{i18n.dialog.unassigned}</span>
                      {ownerId === 'unassigned' ? <Check className="pd-popover__check" size={14} /> : null}
                    </button>
                    {filteredPeople.map((person) => (
                      <button
                        key={person.id}
                        type="button"
                        className="pd-popover__option"
                        data-selected={ownerId === person.id}
                        onClick={() => change({ ownerId: person.id })}
                      >
                        <span className="pd-owner-avatar">{initialsFromName(person.name)}</span>
                        <span>{person.name}</span>
                        {ownerId === person.id ? <Check className="pd-popover__check" size={14} /> : null}
                      </button>
                    ))}
                    {filteredPeople.length === 0 && ownerQuery ? (
                      <p style={{ padding: '8px 10px', fontSize: 'var(--fs-label)', color: 'color-mix(in srgb, var(--text-primary) 50%, transparent)' }}>
                        {i18n.dialog.noContactsMatch}
                      </p>
                    ) : null}
                  </div>
                </PopoverContent>
              </Popover>

              {/* Color pill */}
              {drawerOpen && (
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="pd-pill"
                      data-active="true"
                      aria-label={i18n.dialog.pillColor}
                    >
                      <span className="pd-pill__dot" style={{ ['--pd-pill-dot' as string]: color }} />
                      <Palette className="pd-pill__icon" size={12} style={{ opacity: 0.55 }} />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent className="pd-popover" align="start" sideOffset={6} collisionPadding={10}>
                    <div className="pd-popover__title">{i18n.dialog.pillColor}</div>
                    <div className="pd-color-grid" role="radiogroup" aria-label={i18n.dialog.fieldColor}>
                      {PROJECT_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          role="radio"
                          aria-checked={color === c}
                          data-active={color === c}
                          className="pd-color-swatch"
                          style={{ background: c }}
                          onClick={() => change({ color: c })}
                        >
                          <span className="sr-only">{c}</span>
                        </button>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
              )}
            </div>

            {invalidDates && <p className="pd-v2__hint" role="alert">{i18n.dialog.invalidRange}</p>}
            <div className="pd-drawer" data-open={drawerOpen}>
              <button
                type="button"
                className="pd-drawer__toggle"
                onClick={() => setDrawerOpen((v) => !v)}
                aria-expanded={drawerOpen}
                aria-controls={drawerId}
              >
                <ChevronDown className="pd-drawer__chevron" size={14} />
                <span>{drawerOpen ? i18n.dialog.fewerOptions : i18n.dialog.moreOptions}</span>
              </button>
              <div
                className="pd-drawer__content"
                id={drawerId}
                inert={!drawerOpen}
                onFocus={revealDrawerField}
                onTransitionEnd={event => {
                  if (event.target === event.currentTarget && drawerOpen) revealDrawerField()
                }}
              >
                <div className="pd-drawer__inner">
                  <div className="pd-drawer__row">
                    <span className="pd-drawer__label">{i18n.dialog.fieldNextAction}</span>
                    <input
                      type="text"
                      className="pd-drawer__input"
                      aria-label={i18n.dialog.fieldNextAction}
                      value={nextAction}
                      onChange={(e) => change({ nextAction: e.target.value })}
                      placeholder={i18n.dialog.nextActionPlaceholder}
                      onKeyDown={handleSingleLineEnter}
                    />
                  </div>
                  <div className="pd-drawer__row">
                    <span className="pd-drawer__label">{i18n.dialog.fieldRiskSummary}</span>
                    <textarea
                      className="pd-drawer__textarea"
                      aria-label={i18n.dialog.fieldRiskSummary}
                      value={riskSummary}
                      onChange={(e) => change({ riskSummary: e.target.value })}
                      placeholder={i18n.dialog.riskPlaceholder}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
          {saveFailed && <p className="pd-v2__hint pd-v2__failure" role="alert">{i18n.dialog.saveFailed}</p>}
          <div className="pd-v2__footer">
            <div className="pd-v2__footer-meta">
              {isEditMode && savedLabel ? (
                <span className="pd-save-indicator">{savedLabel}</span>
              ) : (
                <span className="pd-v2__footer-hint">
                  <kbd>⌘</kbd><kbd>↵</kbd> {submitLabel}
                </span>
              )}
            </div>
            <div className="pd-v2__footer-actions">
              {isEditMode ? (
                <>
                  {(saveFailed || titleError || invalidDates) && (
                    <Button type="button" variant="outline" aria-busy={closingAction === 'discard'} disabled={closing} onClick={() => void finish(true)}>
                      {i18n.dialog.discardDraft}
                    </Button>
                  )}
                  <Button type="button" ref={submitRef} aria-busy={closingAction === 'save'} className="project-button project-button--primary" disabled={closing} onClick={() => void finish()}>
                    {submitLabel}
                  </Button>
                </>
              ) : (
                <>
                  <Button type="button" variant="outline" className="project-button project-button--secondary" disabled={closing} onClick={dismiss}>
                    {i18n.dialog.cancel}
                  </Button>
                  <Button
                    type="button"
                    ref={submitRef} aria-busy={closingAction === 'save'} className="project-button project-button--primary"
                    disabled={closing}
                    onClick={() => void finish()}
                  >
                    {submitLabel}
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      </DialogContent>
    </FormDialog>
  )
}

// Mount a fresh draft per edit. A late contact lookup or avatar upload must
// never replace another member's draft.
export const PersonForm = ({ saving, person, onClose, onSubmit }: PersonFormProps) => {
  const i18n = useProjectsI18n()
  const [name, setName] = useState(person?.name ?? '')
  const [roleType, setRoleType] = useState<ProjectPerson['roleType']>(person?.roleType ?? 'collaborator')
  const [phone, setPhone] = useState(person?.phone ?? '')
  const [email, setEmail] = useState(person?.email ?? '')
  const [note, setNote] = useState(person?.note ?? '')
  const signedIn = useIsLoggedIn()
  const [avatarBlobHash, setAvatarBlobHash] = useState(person?.avatarBlobHash)
  const [readyHash, setReadyHash] = useState<string | null>()
  const [shareHash, setShareHash] = useState<string>()
  const shared = Boolean(avatarBlobHash && person?.avatarSyncHash === avatarBlobHash && person.avatarBlobHash === avatarBlobHash)
  const canShare = signedIn && avatarBlobHash && readyHash === avatarBlobHash && !shared
  const avatarSyncHash = shared || (canShare && shareHash === avatarBlobHash) ? avatarBlobHash : undefined
  const [avatarSeed, setAvatarSeed] = useState(person?.avatarSeed ?? person?.id ?? '')
  const [avatarUploading, setAvatarUploading] = useState(false)
  const [avatarError, setAvatarError] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const submitting = useRef(false)
  const avatarInputRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const [contacts, setContacts] = useState<LifePerson[]>([])
  const [contactQuery, setContactQuery] = useState('')
  const [picking, setPicking] = useState(false)
  const pickerRef = useRef<HTMLButtonElement>(null)
  const saveRef = useRef<HTMLButtonElement>(null)
  const photoHintId = useId()

  useEffect(() => {
    if (saveError && !saving) saveRef.current?.focus()
  }, [saveError, saving])

  const submit = async () => {
    if (!name.trim() || avatarUploading || submitting.current) return
    submitting.current = true
    setSaveError(false)
    try {
      // Leave a remote picture change alone when editing only contact details.
      const photoChanged = !person || avatarBlobHash !== person.avatarBlobHash
        || avatarSeed !== (person.avatarSeed ?? person.id) || avatarSyncHash !== person.avatarSyncHash
      await onSubmit({
        name: name.trim(), roleType, phone, email, note,
        ...(photoChanged ? { avatarBlobHash, avatarSyncHash, avatarSeed: avatarSeed || undefined } : {}),
      })
    } catch {
      submitting.current = false
      setSaveError(true)
    }
  }

  const handlePickAvatar = () => avatarInputRef.current?.click()

  const handleAvatarChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setAvatarError(false)
    setAvatarUploading(true)
    try {
      const result = await uploadAvatar(file)
      if (result.ok) {
        if (result.hash !== avatarBlobHash) setReadyHash(undefined)
        setShareHash(undefined)
        setAvatarBlobHash(result.hash)
      } else setAvatarError(true)
    } finally {
      setAvatarUploading(false)
    }
  }

  const handleRegenerateAvatar = () => {
    setAvatarError(false)
    setAvatarBlobHash(undefined)
    setAvatarSeed(nextAvatarSeed)
  }

  const handleRemoveAvatar = () => {
    setAvatarError(false)
    setAvatarBlobHash(undefined)
  }

  useEffect(() => {
    if (person) return
    void peopleRepo.listForPicker().then(setContacts).catch(() => setContacts([]))
  }, [person])

  const filteredContacts = useMemo(() => {
    const q = contactQuery.trim().toLowerCase()
    const list = q
      ? contacts.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.email?.toLowerCase().includes(q) ||
            c.phone?.includes(q) ||
            c.role?.toLowerCase().includes(q)
        )
      : contacts
    return list.slice(0, 20)
  }, [contacts, contactQuery])

  const handleSelectContact = (contact: LifePerson) => {
    setName(contact.name)
    setPhone(contact.phone ?? '')
    setEmail(contact.email ?? '')
    setNote(contact.notes ?? '')
    setPicking(false)
    nameRef.current?.focus()
  }

  return (
    <div className="project-dialog pd-member-form" aria-busy={saving}
      onKeyDown={event => {
        if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat) return
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault()
          void submit()
        }
      }}
    >
      <div className="project-dialog__header">
        <div>
          <p className="project-dialog__eyebrow">{i18n.dialog.peopleEyebrow}</p>
          <DialogTitle className="project-dialog__title">{person ? i18n.dialog.editPerson : i18n.dialog.addPerson}</DialogTitle>
        </div>
      </div>
      <div className="project-dialog__body" inert={saving}>
        {!person && contacts.length > 0 ? (
          <div className="pd-contact-picker">
            <button ref={pickerRef} type="button" className="pd-contact-picker__label"
              aria-expanded={picking} onClick={() => setPicking(!picking)}>
              <User size={14} /> {i18n.dialog.fromContacts} <ChevronDown size={14} />
            </button>
            {picking && (
              <>
                <div className="pd-contact-picker__search-wrap">
                  <Search className="pd-contact-picker__search-icon" size={14} />
                  <input
                    autoFocus
                    className="pd-contact-picker__search"
                    aria-label={i18n.dialog.searchContacts}
                    onKeyDown={event => {
                      if (event.nativeEvent.isComposing || event.keyCode === 229 || event.repeat) return
                      if (event.key === 'Escape') {
                        event.preventDefault()
                        setPicking(false)
                        pickerRef.current?.focus()
                      } else if (event.key === 'Enter' && filteredContacts.length === 1) {
                        event.preventDefault()
                        handleSelectContact(filteredContacts[0])
                      }
                    }}
                    placeholder={i18n.dialog.searchContacts}
                    value={contactQuery}
                    onChange={(e) => setContactQuery(e.target.value)}
                  />
                </div>
                <div className="pd-contact-picker__list">
                  {filteredContacts.length === 0 ? (
                    <p className="pd-contact-picker__empty">{i18n.dialog.noContactsMatch}</p>
                  ) : (
                    filteredContacts.map((contact) => {
                      const color = GROUP_COLORS[contact.group] ?? '#9ca3af'
                      return (
                        <button
                          key={contact.id}
                          type="button"
                          className="pd-contact-item"
                          onClick={() => handleSelectContact(contact)}
                        >
                          <span
                            className="pd-contact-item__avatar"
                            style={{ background: color + '22', color }}
                          >
                            {contact.avatarInitials || contact.name.slice(0, 2).toUpperCase()}
                          </span>
                          <span className="pd-contact-item__info">
                            <span className="pd-contact-item__name">{contact.name}</span>
                            {contact.role || contact.group ? (
                              <span className="pd-contact-item__meta">{contact.role || contact.group}</span>
                            ) : null}
                          </span>
                        </button>
                      )
                    })
                  )}
                </div>
              </>
            )}
          </div>
        ) : null}
        {/* Avatar uploader */}
        <div className="pd-avatar-uploader">
          <Avatar
            alt=""
            name={name || person?.name || '?'}
            blobHash={avatarBlobHash}
            onPhotoReady={setReadyHash}
            seed={avatarSeed || person?.id || name}
            size={72}
          />
          <div className="pd-avatar-uploader__actions">
            <button
              type="button"
              className="pd-avatar-uploader__btn"
              aria-describedby={photoHintId}
              onClick={handlePickAvatar}
              disabled={avatarUploading}
            >
              <ImagePlus size={13} />
              {avatarUploading ? '…' : i18n.dialog.avatarUpload}
            </button>
            <button
              type="button"
              className="pd-avatar-uploader__btn"
              onClick={handleRegenerateAvatar}
              disabled={avatarUploading}
            >
              <RefreshCcw size={13} />
              {i18n.dialog.avatarRegenerate}
            </button>
            {avatarBlobHash ? (
              <button
                type="button"
                className="pd-avatar-uploader__btn pd-avatar-uploader__btn--danger"
                onClick={handleRemoveAvatar}
                disabled={avatarUploading}
              >
                <Trash2 size={13} />
                {i18n.dialog.avatarRemove}
              </button>
            ) : null}
            {canShare ? (
              <label className="pd-avatar-uploader__hint pd-avatar-uploader__choice">
                <input type="checkbox" checked={shareHash === avatarBlobHash} disabled={avatarUploading}
                  onChange={event => setShareHash(event.target.checked ? avatarBlobHash : undefined)} />
                <span id={photoHintId}>{i18n.dialog.sharePhoto}</span>
              </label>
            ) : (
              <span id={photoHintId} className="pd-avatar-uploader__hint">
                {shared && <Cloud size={14} aria-hidden />}
                {shared ? i18n.dialog.sharedPhoto : signedIn && avatarBlobHash && readyHash === null ? i18n.dialog.photoMissing : i18n.dialog.avatarLocal}
              </span>
            )}
          </div>
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => { void handleAvatarChange(event) }}
          />
        </div>

        {avatarError && <p role="alert" className="pd-member-error">{i18n.dialog.avatarFailed}</p>}
        <div className="project-dialog__grid project-dialog__grid--single">
          <label className="project-dialog__field">
            <span>{i18n.dialog.fieldName}</span>
            <Input ref={nameRef} autoFocus aria-required="true" value={name} onChange={(event) => setName(event.target.value)} className={inputClassName} placeholder={i18n.dialog.namePlaceholder} />
          </label>
        </div>
        <div className="project-dialog__grid">
          <label className="project-dialog__field">
            <span>{i18n.dialog.fieldRole}</span>
            <Select value={roleType} onValueChange={(value: ProjectPerson['roleType']) => setRoleType(value)}>
              <SelectTrigger className={inputClassName}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="owner">{i18n.roles.owner}</SelectItem>
                <SelectItem value="collaborator">{i18n.roles.collaborator}</SelectItem>
                <SelectItem value="reviewer">{i18n.roles.reviewer}</SelectItem>
                <SelectItem value="external">{i18n.roles.external}</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <label className="project-dialog__field">
            <span>{i18n.dialog.fieldPhone}</span>
            <Input inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} className={inputClassName} placeholder={i18n.dialog.phonePlaceholder} />
          </label>
        </div>
        <div className="project-dialog__grid">
          <label className="project-dialog__field">
            <span>{i18n.dialog.fieldEmail}</span>
            <Input inputMode="email" value={email} onChange={(event) => setEmail(event.target.value)} className={inputClassName} placeholder={i18n.dialog.emailPlaceholder} />
          </label>
          <label className="project-dialog__field">
            <span>{i18n.dialog.fieldNote}</span>
            <Input value={note} onChange={(event) => setNote(event.target.value)} className={inputClassName} placeholder={i18n.dialog.notePlaceholder} />
          </label>
        </div>
      </div>
      {saveError && <p role="alert" className="pd-member-error">{i18n.dialog.saveFailed}</p>}
      <div className="project-dialog__footer">
        <Button type="button" variant="outline" className="project-button project-button--secondary" disabled={saving} onClick={onClose}>
          {i18n.dialog.cancel}
        </Button>
        <Button ref={saveRef} aria-busy={saving} type="button" className="project-button project-button--primary"
          disabled={!name.trim() || avatarUploading || saving} onClick={() => void submit()}>
          {person ? i18n.dialog.savePerson : i18n.dialog.addPerson}
        </Button>
      </div>
    </div>
  )
}

type ProjectTaskPayload = {
  title: string
  description: string
  status: TaskStatus
  priority: 'high' | 'medium' | 'low'
  ownerId?: string
  dueDate?: string
  startDate?: string
}

type ProjectTaskDialogProps = {
  open: boolean
  task?: TaskItem | null
  people: ProjectPerson[]
  onClose: () => void
  onAutoSave?: (payload: ProjectTaskPayload) => Promise<void> | void
  onSubmit: (payload: ProjectTaskPayload) => Promise<void> | void
}

export const ProjectTaskDialog = ({ open, task, people, onClose, onAutoSave, onSubmit }: ProjectTaskDialogProps) => {
  const i18n = useProjectsI18n()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [status, setStatus] = useState<TaskStatus>('todo')
  const [priority, setPriority] = useState<'high' | 'medium' | 'low'>('medium')
  const [ownerId, setOwnerId] = useState('unassigned')
  const [startDate, setStartDate] = useState('')
  const [dueDate, setDueDate] = useState('')

  const isInitializedRef = useRef(false)

  useEffect(() => {
    isInitializedRef.current = false
    if (!open) return
    setTitle(task?.title ?? '')
    setDescription(task?.description ?? '')
    setStatus(task?.status ?? 'todo')
    setPriority(task?.priority ?? 'medium')
    setOwnerId(task?.ownerId ?? 'unassigned')
    setStartDate(task?.startDate ?? '')
    setDueDate(task?.dueDate ?? '')
  }, [open, task])

  useEffect(() => {
    if (!open || !onAutoSave || !task) return
    if (!isInitializedRef.current) {
      isInitializedRef.current = true
      return
    }
    const timer = setTimeout(() => {
      void onAutoSave({
        title, description, status, priority,
        ownerId: ownerId === 'unassigned' ? undefined : ownerId,
        startDate: startDate || undefined,
        dueDate: dueDate || undefined,
      })
    }, 400)
    return () => clearTimeout(timer)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, description, status, priority, ownerId, startDate, dueDate])

  const isEditMode = !!task && !!onAutoSave

  return (
    <Dialog
      open={open}
      onClose={onClose}
      panelClassName="w-[min(620px,calc(100vw-32px))] rounded-[var(--radius-lg)] border border-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] bg-[var(--bg-elevated)]"
      contentClassName="p-0"
    >
      <div className="project-dialog">
        <div className="project-dialog__header">
          <div>
            <p className="project-dialog__eyebrow">{i18n.dialog.tasksEyebrow}</p>
            <h2 className="project-dialog__title">{task ? i18n.dialog.editTask : i18n.dialog.addTask}</h2>
          </div>
        </div>
        <div className="project-dialog__body">
          <div className="project-dialog__grid project-dialog__grid--single">
            <label className="project-dialog__field">
              <span>{i18n.dialog.fieldTitle}</span>
              <Input value={title} onChange={(event) => setTitle(event.target.value)} className={inputClassName} placeholder={i18n.dialog.taskTitlePlaceholder} />
            </label>
          </div>
          <div className="project-dialog__grid project-dialog__grid--single">
            <label className="project-dialog__field">
              <span>{i18n.dialog.fieldDescription}</span>
              <Textarea value={description} onChange={(event) => setDescription(event.target.value)} className={textareaClassName} placeholder={i18n.dialog.taskDescPlaceholder} />
            </label>
          </div>
          <div className="project-dialog__grid">
            <label className="project-dialog__field">
              <span>{i18n.dialog.fieldStatus}</span>
              <Select value={status} onValueChange={(value: TaskStatus) => setStatus(value)}>
                <SelectTrigger className={inputClassName}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todo">{i18n.dialog.taskStatusTodo}</SelectItem>
                  <SelectItem value="doing">{i18n.dialog.taskStatusInProgress}</SelectItem>
                  <SelectItem value="done">{i18n.dialog.taskStatusDone}</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="project-dialog__field">
              <span>{i18n.dialog.fieldPriority}</span>
              <Select value={priority} onValueChange={(value: 'high' | 'medium' | 'low') => setPriority(value)}>
                <SelectTrigger className={inputClassName}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="high">{i18n.dialog.priorityHigh}</SelectItem>
                  <SelectItem value="medium">{i18n.dialog.priorityMedium}</SelectItem>
                  <SelectItem value="low">{i18n.dialog.priorityLow}</SelectItem>
                </SelectContent>
              </Select>
            </label>
          </div>
          <div className="project-dialog__grid">
            <label className="project-dialog__field">
              <span>{i18n.dialog.fieldOwner}</span>
              <Select value={ownerId} onValueChange={setOwnerId}>
                <SelectTrigger className={inputClassName}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="unassigned">{i18n.dialog.unassigned}</SelectItem>
                  {people.map((person) => (
                    <SelectItem key={person.id} value={person.id}>{person.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="project-dialog__field">
              <span>{i18n.dialog.fieldStartDate}</span>
              <Input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} className={inputClassName} />
            </label>
          </div>
          <div className="project-dialog__grid project-dialog__grid--single">
            <label className="project-dialog__field">
              <span>{i18n.dialog.fieldDueDate}</span>
              <Input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} className={inputClassName} />
            </label>
          </div>
        </div>
        <div className="project-dialog__footer">
          {isEditMode ? (
            <Button type="button" className="project-button project-button--primary" onClick={onClose}>
              {i18n.dialog.done}
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" className="project-button project-button--secondary" onClick={onClose}>
                {i18n.dialog.cancel}
              </Button>
              <Button
                type="button"
                className="project-button project-button--primary"
                disabled={title.trim().length === 0}
                onClick={() => void onSubmit({
                  title,
                  description,
                  status,
                  priority,
                  ownerId: ownerId === 'unassigned' ? undefined : ownerId,
                  startDate: startDate || undefined,
                  dueDate: dueDate || undefined,
                })}
              >
                {i18n.dialog.addTask}
              </Button>
            </>
          )}
        </div>
      </div>
    </Dialog>
  )
}
