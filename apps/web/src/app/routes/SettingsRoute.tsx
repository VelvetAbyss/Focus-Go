import AnonymousCountsSetting from '../../shared/metrics/AnonymousCountsSetting'
import { useSyncAuthRequired } from '../../data/sync/auth'
import { LEGAL_DOCUMENTS, policyUrl, type LegalDocument, type LegalDocumentKey } from '../../shared/legal/policies'
import { Suspense, lazy, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { motion } from 'motion/react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowLeft,
  Bell,
  Brush,
  CheckCircle2,
  Database,
  KeyRound,
  LayoutGrid,
  Languages,
  Palette,
  Thermometer,
  Hash,
  ExternalLink,
  ChevronDown,
  LocateFixed,
  Scale,
  Shield,
  Sparkles,
  SunMedium,
  Waves,
  AlertTriangle,
  BellRing,
  Clock3,
  Lightbulb,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { fetchApi } from '../../shared/apiBase'
import { pauseSymbolicSyncForReset, resumeSymbolicSyncAfterResetFailure } from '../../features/symbolic/sync'
import { dashboardRepo } from '../../data/repositories/dashboardRepo'
import { db, requestCrossTabDbReset } from '../../data/db'
import { DB_NAME, DB_VERSION, TABLES } from '../../data/db/schema'
import { applyTheme, readStoredThemePreference, resolveTheme, subscribeTheme, writeStoredThemePreference } from '../../shared/theme/theme'
import {
  applyThemePackPreview,
  clearThemePackPreview,
  THEME_BEFORE_MODE_TOGGLE_EVENT,
  type ThemePackId,
} from '../../shared/theme/themePack'
import type { DashboardLayout } from '../../data/models/types'
import { usePreferences } from '../../shared/prefs/usePreferences'
import InteractionSoundSettings from './InteractionSoundSettings'
import {
  disableWebPush,
  enableWebPush,
  fetchWebPushConfig,
  isWebPushSupported,
  readWebPushEnabled,
  sendWebPushTest,
} from '../../shared/push/webPush'
import { useI18n } from '../../shared/i18n/useI18n'
import type { LanguageCode } from '../../shared/i18n/types'
import { useToast } from '../../shared/ui/toast/toast'
import {
  createBackupDownload,
  createBrowserStorageAdapter,
  createTableDatabaseAdapter,
  downloadBackupFile,
  exportLocalBackup,
  importLocalBackup,
  IncompleteBackupError,
  readBackupFile,
  type ParsedLocalBackup,
} from '../../shared/backup/localBackup'
import { BACKUP_SUMMARY_KINDS, countLocalData, summarizeBackup, type BackupCounts } from '../../shared/backup/backupSummary'
import { useSyncActions, useSyncStatus } from '../../data/sync/service'
import { restampLocalSnapshotForRestore } from '../../data/sync/repository'
import DataSafetyNotice from '../layout/DataSafetyNotice'
import { prepareLocalDataRemoval } from '../../data/sync/safety'
import { clearLocalUserData, recoverAfterInterruptedReset } from '../../data/sync/repository'
import { resetRxdbSyncDatabase } from '../../data/sync/rxdb'
import { wipeServerData } from '../../data/sync/wipeServerData'
import { listSyncConflicts, markSyncConflictReviewed, restoreNoteConflictAsCopy, type SyncConflictRecord } from '../../data/sync/conflicts'
import { getAuth, useCloudSyncQuota, useIsLoggedIn } from '../../store/auth'
import { buildNoteDetailRoute, ROUTES } from './routes'
import { useDiscoveryReset } from '../../shared/discovery/useDiscoveryHint'
import { useAuthGate } from '../../features/auth/AuthGateContext'
import {
  buildLocalSuggestions,
  MAX_CITY_SUGGESTIONS,
  MIN_CITY_QUERY_LENGTH,
  normalizeQuery,
  searchRemoteCitySuggestions,
  type CitySuggestion,
} from '../../shared/location/citySuggestions'
import { readLayoutLocked, writeLayoutLocked } from '../../shared/prefs/dashboardLayoutLock'
import { readAutoPageEnabled, writeAutoPageEnabled } from '../../features/dashboard/autoPage'
import { syncedPreferencesRepo, SYNCED_PREFERENCES_UPDATED_EVENT } from '../../data/repositories/syncedPreferencesRepo'
import AmbientSettingsSection from './AmbientSettingsSection'
import {
  clearPersonalApiKey,
  readPersonalApiKey,
  writePersonalApiKey,
  type PersonalApiKeyService,
} from '../../shared/integrations/personalApiKeys'

const LoginModal = lazy(() => import('../layout/LoginModal'))
import { appIntlLocale } from '../../shared/i18n/format'
import ActiveIndicator from '../../shared/motion/ActiveIndicator'
import { DURATION, EASE } from '../../shared/motion/tokens'

const conflictPreview = (document: Record<string, unknown>, entityType: string) => {
  if (entityType === 'notes') {
    const title = typeof document.title === 'string' ? document.title : ''
    const body = typeof document.contentMd === 'string' ? document.contentMd : ''
    return [title, body].filter(Boolean).join('\n\n') || JSON.stringify(document, null, 2)
  }
  if (entityType === 'tasks') {
    const fields = ['title', 'description', 'status', 'priority', 'dueDate', 'taskNoteContentMd']
    return fields.filter((field) => document[field] != null && document[field] !== '')
      .map((field) => `${field}: ${String(document[field])}`).join('\n') || JSON.stringify(document, null, 2)
  }
  return JSON.stringify(document, null, 2)
}

type ThemeSelection = 'system' | 'light' | 'dark'
type SettingsSection = 'appearance' | 'experience' | 'weather' | 'integrations' | 'data' | 'legal' | 'feedback'


const SECTION_META_KEYS: Array<{
  key: SettingsSection
  titleKey:
    | 'settings.module.appearance.title'
    | 'settings.module.experience.title'
    | 'settings.module.weather.title'
    | 'settings.module.integrations.title'
    | 'settings.module.data.title'
    | 'settings.module.legal.title'
    | 'settings.module.feedback.title'
  hintKey:
    | 'settings.module.appearance.hint'
    | 'settings.module.experience.hint'
    | 'settings.module.weather.hint'
    | 'settings.module.integrations.hint'
    | 'settings.module.data.hint'
    | 'settings.module.legal.hint'
    | 'settings.module.feedback.hint'
  icon: typeof Brush
}> = [
  { key: 'appearance', titleKey: 'settings.module.appearance.title', hintKey: 'settings.module.appearance.hint', icon: Brush },
  { key: 'experience', titleKey: 'settings.module.experience.title', hintKey: 'settings.module.experience.hint', icon: Sparkles },
  { key: 'weather', titleKey: 'settings.module.weather.title', hintKey: 'settings.module.weather.hint', icon: SunMedium },
  { key: 'integrations', titleKey: 'settings.module.integrations.title', hintKey: 'settings.module.integrations.hint', icon: KeyRound },
  { key: 'data', titleKey: 'settings.module.data.title', hintKey: 'settings.module.data.hint', icon: Database },
  { key: 'legal', titleKey: 'settings.module.legal.title', hintKey: 'settings.module.legal.hint', icon: Shield },
  { key: 'feedback', titleKey: 'settings.module.feedback.title', hintKey: 'settings.module.feedback.hint', icon: Bell },
]

const LEGAL_ROOT_PATH = `${ROUTES.SETTINGS}/legal`


const FEEDBACK_TYPES = ['feature_request', 'bug', 'confusion', 'praise'] as const
type FeedbackType = (typeof FEEDBACK_TYPES)[number]

// Follow the container layout (which also changes when the sidebar collapses).
const useSettingsNavigation = (section: SettingsSection, language: LanguageCode) => {
  const listRef = useRef<HTMLDivElement>(null)
  const railRef = useRef<HTMLDivElement>(null)
  const [orientation, setOrientation] = useState<'horizontal' | 'vertical'>('horizontal')

  useLayoutEffect(() => {
    const list = listRef.current
    const rail = railRef.current
    if (!list || !rail) return

    // Back/forward can change the selection without moving the keyboard cursor.
    if (list.contains(document.activeElement)) {
      list.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true })
    }

    const sync = () => {
      const vertical = getComputedStyle(list).flexDirection === 'column'
      setOrientation(vertical ? 'vertical' : 'horizontal')
      const active = list.querySelector<HTMLElement>('[aria-selected="true"]')
      if (!active) return
      // Only scroll the picker. Scrolling the whole page would move the form on short screens.
      const item = active.getBoundingClientRect()
      const box = (vertical ? rail : list).getBoundingClientRect()
      if (vertical) {
        if (item.top < box.top + 4) rail.scrollTop += item.top - box.top - 4
        else if (item.bottom > box.bottom - 4) rail.scrollTop += item.bottom - box.bottom + 4
      } else {
        if (item.left < box.left + 12) list.scrollLeft += item.left - box.left - 12
        else if (item.right > box.right - 12) list.scrollLeft += item.right - box.right + 12
      }
    }

    sync()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(sync)
    observer.observe(list)
    observer.observe(rail)
    return () => observer.disconnect()
  }, [section, language])

  return { listRef, railRef, orientation }
}

const FeedbackForm = () => {
  const { t, language } = useI18n()
  const id = useId()
  const titleRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const [fbType, setFbType] = useState<FeedbackType>('feature_request')
  const bodyHint: Record<FeedbackType, string> = language === 'zh' ? {
    feature_request: '想完成什么？现在需要哪些步骤，希望怎样改进？',
    bug: '请描述操作步骤、预期结果和实际结果，并注明设备和应用版本。',
    confusion: '在哪个页面遇到困难？当时想完成什么？',
    praise: '哪项功能帮到了你？可以分享一次使用经历。',
  } : {
    feature_request: 'What would you like to do? Describe your current steps and how they could improve.',
    bug: 'Include steps, expected and actual results, your device and app version.',
    confusion: 'Which screen was unclear? What were you trying to do?',
    praise: 'Which feature helped you? Share an example.',
  }
  const [fbTitle, setFbTitle] = useState('')
  const [fbBody, setFbBody] = useState('')
  const [fbEmail, setFbEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<'title' | 'body' | 'generic' | null>(null)

  const reset = () => {
    setFbTitle('')
    setFbBody('')
    setFbEmail('')
    setFbType('feature_request')
    setSubmitted(false)
    setError(null)
  }

  const submit = async () => {
    if (!fbTitle.trim()) {
      setError('title')
      titleRef.current?.focus()
      return
    }
    if (!fbBody.trim()) {
      setError('body')
      bodyRef.current?.focus()
      return
    }
    setError(null)
    setSubmitting(true)
    try {
      const res = await fetchApi('/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: fbType,
          title: fbTitle.trim(),
          body: fbBody.trim(),
          email: fbEmail.trim() || undefined,
          pageContext: typeof window !== 'undefined' ? window.location.pathname : undefined,
          userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
        }),
      })
      if (!res.ok) throw new Error(`${res.status}`)
      setSubmitted(true)
    } catch {
      setError('generic')
    } finally {
      setSubmitting(false)
    }
  }

  if (submitted) {
    return (
      <motion.div
        className="flex flex-col items-center gap-4 rounded-2xl border border-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] bg-[color-mix(in_srgb,var(--bg-elevated)_90%,transparent)] p-8 text-center text-[var(--text-primary)] shadow-sm dark:border-white/10 dark:bg-background/50 dark:text-foreground"
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: DURATION.medium, ease: EASE.emphasized }}
      >
        <CheckCircle2 className="h-10 w-10 text-[color:var(--accent)]" />
        <div className="space-y-1">
          <h3 className="text-base font-semibold">{t('settings.feedback.success.title')}</h3>
          <p className="text-sm text-[color-mix(in_srgb,var(--text-primary)_68%,transparent)] dark:text-muted-foreground">{t('settings.feedback.success.body')}</p>
        </div>
        <Button type="button" variant="outline" onClick={reset}>
          {t('settings.feedback.success.again')}
        </Button>
      </motion.div>
    )
  }

  return (
    <motion.div
      className="space-y-5 sm:rounded-2xl sm:border sm:border-border sm:p-6 text-foreground"
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: DURATION.slow, ease: EASE.emphasized }}
    >
      <div>
        <h2 className="type-section-title">{t('settings.feedback.title')}</h2>
        <p className="mt-1 text-sm leading-6 text-[color-mix(in_srgb,var(--text-primary)_68%,transparent)] dark:text-muted-foreground">{t('settings.feedback.description')}</p>
      </div>

      <div className="space-y-4">
        <fieldset className="min-w-0">
          <legend className="mb-1.5 text-xs font-semibold uppercase tracking-[var(--tracking-caps)] text-muted-foreground">
            {t('settings.feedback.type.label')}
          </legend>
          <div className="flex flex-wrap gap-2">
            {FEEDBACK_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                aria-pressed={fbType === type}
                onClick={() => setFbType(type)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold transition ${
                  fbType === type
                    ? 'border-[var(--accent)] bg-[var(--accent-wash)] text-[var(--ink-1)]'
                    : 'border-[color-mix(in_srgb,var(--text-primary)_14%,transparent)] bg-[color-mix(in_srgb,var(--bg-elevated)_60%,transparent)] text-[color-mix(in_srgb,var(--text-primary)_72%,transparent)] hover:border-[color-mix(in_srgb,var(--text-primary)_28%,transparent)] dark:border-white/14 dark:bg-white/10 dark:text-foreground/72'
                }`}
              >
                {fbType === type && <CheckCircle2 size={14} color="var(--accent)" aria-hidden />}
                {t(`settings.feedback.type.${type}`)}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="space-y-1.5">
          <label htmlFor={id + '-title'} className="text-xs font-semibold uppercase tracking-[var(--tracking-caps)] text-[var(--text-tertiary)] dark:text-muted-foreground">
            {t('settings.feedback.title.label')}
          </label>
          <Input
            id={id + '-title'}
            ref={titleRef}
            aria-required="true"
            aria-invalid={error === 'title'}
            aria-describedby={error === 'title' ? id + '-title-error' : undefined}
            value={fbTitle}
            onChange={(e) => { setFbTitle(e.target.value); if (error !== 'body') setError(null) }}
            placeholder={t('settings.feedback.title.placeholder')}
            maxLength={200}
            className="scroll-my-10 border-[color-mix(in_srgb,var(--text-primary)_14%,transparent)] bg-[color-mix(in_srgb,var(--bg-elevated)_70%,transparent)] dark:bg-white/10"
          />
          {error === 'title' && (
            <p id={id + '-title-error'} role="alert" className="text-sm text-destructive">{t('settings.feedback.error.title.required')}</p>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor={id + '-body'} className="text-xs font-semibold uppercase tracking-[var(--tracking-caps)] text-[var(--text-tertiary)] dark:text-muted-foreground">
            {t('settings.feedback.body.label')}
          </label>
          <textarea
            id={id + '-body'}
            ref={bodyRef}
            aria-required="true"
            aria-invalid={error === 'body'}
            aria-describedby={error === 'body' ? id + '-body-error' : undefined}
            value={fbBody}
            onChange={(e) => { setFbBody(e.target.value); if (error !== 'title') setError(null) }}
            placeholder={bodyHint[fbType]}
            maxLength={5000}
            rows={5}
            className="w-full scroll-my-10 resize-y rounded-md border border-[color-mix(in_srgb,var(--text-primary)_14%,transparent)] bg-[color-mix(in_srgb,var(--bg-elevated)_70%,transparent)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder-[color-mix(in_srgb,var(--text-primary)_38%,transparent)] outline-none transition focus-visible:ring-2 focus-visible:ring-[color:var(--focus-ring)] dark:border-white/14 dark:bg-white/10 dark:text-foreground dark:placeholder-white/38"
          />
          {error === 'body' && (
            <p id={id + '-body-error'} role="alert" className="text-sm text-destructive">{t('settings.feedback.error.body.required')}</p>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor={id + '-email'} className="text-xs font-semibold uppercase tracking-[var(--tracking-caps)] text-[var(--text-tertiary)] dark:text-muted-foreground">
            {t('settings.feedback.email.label')}
          </label>
          <Input
            type="email"
            id={id + '-email'}
            value={fbEmail}
            onChange={(e) => setFbEmail(e.target.value)}
            placeholder={t('settings.feedback.email.placeholder')}
            className="border-[color-mix(in_srgb,var(--text-primary)_14%,transparent)] bg-[color-mix(in_srgb,var(--bg-elevated)_70%,transparent)] dark:bg-white/10"
          />
        </div>

        {error === 'generic' && (
          <p role="alert" className="text-sm text-destructive">{t('settings.feedback.error.generic')}</p>
        )}

        <Button
          type="button"
          disabled={submitting}
          onClick={() => void submit()}
          className="w-full sm:w-auto"
        >
          {submitting ? t('settings.feedback.submitting') : t('settings.feedback.submit')}
        </Button>
      </div>
    </motion.div>
  )
}

type SettingRowProps = {
  icon: typeof Brush
  title: string
  description: ReactNode
  children: ReactNode
}

const DesktopNotificationRow = () => {
  const { t } = useI18n()
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() => {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') return 'unsupported'
    return Notification.permission
  })

  const requestPermission = async () => {
    if (typeof Notification === 'undefined') return
    try {
      const result = await Notification.requestPermission()
      setPermission(result)
    } catch (error) {
      console.warn('[Settings] notification permission request failed', error)
    }
  }

  let content: ReactNode
  if (permission === 'unsupported') {
    content = <span className="text-xs text-muted-foreground">—</span>
  } else if (permission === 'granted') {
    content = <span className="text-xs font-semibold text-tone-done">✓</span>
  } else if (permission === 'denied') {
    content = (
      <span className="text-xs text-tone-urgent">{t('tasks.reminder.desktopBlocked')}</span>
    )
  } else {
    content = (
      <Button variant="outline" size="sm" onClick={() => void requestPermission()}>
        {t('tasks.reminder.enableDesktopButton')}
      </Button>
    )
  }

  return (
    <SettingRow
      icon={Bell}
      title={t('tasks.reminder.enableDesktopTitle')}
      description={t('tasks.reminder.enableDesktopHint')}
    >
      {content}
    </SettingRow>
  )
}

/** Server-sent reminders for this device (Web Push), for when every tab is closed. */
const WebPushRow = () => {
  const { t, language } = useI18n()
  const { taskReminderEnabled, taskReminderLeadMinutes } = usePreferences()
  const isLoggedIn = useIsLoggedIn()
  const supported = isWebPushSupported()
  const [enabled, setEnabled] = useState(readWebPushEnabled)
  const [available, setAvailable] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  useEffect(() => {
    if (!supported) return
    let cancelled = false
    void Promise.all([navigator.serviceWorker.getRegistration().catch(() => undefined), fetchWebPushConfig()]).then(([registration, config]) => {
      if (!cancelled) setAvailable(Boolean(registration) && config.enabled)
    })
    return () => {
      cancelled = true
    }
  }, [supported])

  // Turning reminders off elsewhere turns this off too (useWebPushLifecycle).
  useEffect(() => {
    if (!taskReminderEnabled) setEnabled(false)
  }, [taskReminderEnabled])

  const blockedReason = !supported
    ? t('settings.webPush.unsupported')
    : !isLoggedIn
      ? t('settings.webPush.signIn')
      : !taskReminderEnabled
        ? t('settings.webPush.needsReminders')
        : available === false
          ? t('settings.webPush.unavailable')
          : null

  const handleToggle = async (checked: boolean) => {
    setBusy(true)
    setNote(null)
    try {
      if (!checked) {
        await disableWebPush()
        setEnabled(false)
        return
      }
      const result = await enableWebPush({ leadMinutes: taskReminderLeadMinutes, language })
      setEnabled(result === 'on')
      if (result === 'denied') setNote(t('settings.webPush.denied'))
      else if (result === 'unavailable') setAvailable(false)
      else if (result === 'failed') setNote(t('settings.webPush.failed'))
      else if (result === 'signed-out') setNote(t('settings.webPush.signIn'))
      else if (result === 'update-needed') setNote(t('settings.webPush.updateNeeded'))
    } finally {
      setBusy(false)
    }
  }

  const handleTest = async () => {
    setBusy(true)
    const ok = await sendWebPushTest()
    setNote(ok ? t('settings.webPush.testSent') : t('settings.webPush.testFailed'))
    setBusy(false)
  }

  return (
    <SettingRow
      icon={BellRing}
      title={t('settings.webPush.title')}
      description={note ?? blockedReason ?? t('settings.webPush.description')}
    >
      <div className="flex items-center gap-2">
        {enabled && !blockedReason ? (
          <Button variant="outline" size="sm" onClick={() => void handleTest()} disabled={busy}>
            {t('settings.webPush.test')}
          </Button>
        ) : null}
        <Switch
          checked={enabled && !blockedReason}
          disabled={busy || Boolean(blockedReason) || available === null}
          onCheckedChange={(checked) => void handleToggle(checked)}
          aria-label={t('settings.webPush.title')}
        />
      </div>
    </SettingRow>
  )
}

const SettingRow = ({ icon: Icon, title, description, children }: SettingRowProps) => (
  <motion.div
    layout
    className="settings-field-row grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center"
    initial={{ opacity: 0, y: 18, scale: 0.98 }}
    animate={{ opacity: 1, y: 0, scale: 1 }}
    transition={{ duration: DURATION.slow, ease: EASE.emphasized }}
  >
    <div className="flex gap-3">
      <div className="mt-0.5 rounded-md border border-border/80 bg-muted/60 p-2 text-muted-foreground">
        <Icon className="h-4 w-4" />
      </div>
      <div className="space-y-1">
        <h3 className="type-label text-foreground">{title}</h3>
        <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
      </div>
    </div>
    <div className="w-full lg:w-auto lg:justify-self-end">{children}</div>
  </motion.div>
)

const LegalEntryCard = ({
  icon: Icon,
  title,
  summary,
  onClick,
}: {
  icon: typeof Shield
  title: string
  summary: string
  onClick: () => void
}) => (
  <motion.button
    type="button"
    data-auth-preview-allowed="true"
    onClick={onClick}
    className="settings-legal-entry w-full self-stretch rounded-2xl border border-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] bg-[color-mix(in_srgb,var(--bg-elevated)_90%,transparent)] p-5 text-left text-[var(--text-primary)] shadow-sm transition hover:-translate-y-0.5 hover:shadow-md dark:border-white/10 dark:bg-background/50 dark:text-foreground"
    initial={{ opacity: 0, y: 18, scale: 0.98 }}
    animate={{ opacity: 1, y: 0, scale: 1 }}
    transition={{ duration: DURATION.slow, ease: EASE.emphasized }}
  >
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-2">
        <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] bg-[color-mix(in_srgb,var(--bg-elevated)_70%,transparent)] text-[var(--text-primary)] dark:border-white/10 dark:bg-white/10 dark:text-foreground">
          <Icon className="h-5 w-5" />
        </div>
        <div>
          <h3 className="text-base font-semibold">{title}</h3>
          <p className="mt-1 text-sm leading-6 text-[color-mix(in_srgb,var(--text-primary)_72%,transparent)] dark:text-muted-foreground">{summary}</p>
        </div>
      </div>
      <ArrowLeft className="h-4 w-4 rotate-180 text-[color-mix(in_srgb,var(--text-primary)_48%,transparent)] dark:text-muted-foreground" />
    </div>
  </motion.button>
)

const LegalDocumentView = ({
  title,
  summary,
  updatedAt,
  sections,
  backLabel,
  historyLink,
  onBack,
}: LegalDocument & {
  backLabel: string
  historyLink: ReactNode
  onBack: () => void
}) => (
  <motion.div
    className="space-y-5"
    initial={{ opacity: 0, y: 18 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: DURATION.slow, ease: EASE.emphasized }}
  >
    <div className="pb-1">
      <Button
        type="button"
        variant="outline"
        className="rounded-full border-[color-mix(in_srgb,var(--text-primary)_12%,transparent)] bg-[color-mix(in_srgb,var(--bg-elevated)_70%,transparent)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] dark:border-white/10 dark:bg-background/40 dark:text-foreground"
        onClick={onBack}
      >
        <ArrowLeft className="mr-1 h-4 w-4" />
        {backLabel}
      </Button>
    </div>

    <div className="settings-document">
      <div className="max-w-3xl space-y-8">
        <header className="space-y-2">
          <h2 className="type-section-title">{title}</h2>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            <span>{updatedAt}</span>
            {historyLink}
          </div>
          <p className="text-sm leading-6 text-muted-foreground">{summary}</p>
        </header>

        <div className="space-y-6">
          {sections.map((section) => (
            <section key={section.heading} className="space-y-2">
              <h3 className="type-section-title">{section.heading}</h3>
              <div className="space-y-3">
                {section.paragraphs.map((paragraph) => (
                  <p key={paragraph} className="text-sm leading-7 text-[color-mix(in_srgb,var(--text-primary)_78%,transparent)] dark:text-muted-foreground">
                    {paragraph}
                  </p>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  </motion.div>
)

const SettingsRoute = () => {
  const location = useLocation()
  const navigate = useNavigate()
  const { language, t } = useI18n()
  const { requireAuth, isGated } = useAuthGate()
  const isLoggedIn = useIsLoggedIn()
  const [showLoginModal, setShowLoginModal] = useState(false)
  const syncAuthRequired = useSyncAuthRequired()
  const cloudSyncQuota = useCloudSyncQuota()
  const toast = useToast()
  const syncState = useSyncStatus()
  const [syncConflicts, setSyncConflicts] = useState<SyncConflictRecord[]>([])
  const [restoringConflictId, setRestoringConflictId] = useState<string | null>(null)
  const { enabled: cloudSyncEnabled, setEnabled: setCloudSyncEnabled, syncNow } = useSyncActions()
  const sectionParam = new URLSearchParams(location.search).get('section')
  const activeSection = SECTION_META_KEYS.find(({ key }) => key !== 'legal' && key === sectionParam)?.key
    ?? (location.hash === '#sounds' ? 'experience' : 'appearance')
  const [layoutLocked, setLayoutLocked] = useState(() => readLayoutLocked())
  const [autoPage, setAutoPage] = useState(() => readAutoPageEnabled())
  const [theme, setTheme] = useState<ThemeSelection>('system')
  const [themePackSelection, setThemePackSelection] = useState<ThemePackId>('theme-a')
  const [themePackPreview, setThemePackPreview] = useState<ThemePackId | null>(null)
  const [pageEntered, setPageEntered] = useState(false)
  const [dashboard, setDashboard] = useState<DashboardLayout | null>(null)
  const [isResetting, setIsResetting] = useState(false)
  const [isExporting, setIsExporting] = useState(false)
  const [checkingBackup, setCheckingBackup] = useState(false)
  const [backupError, setBackupError] = useState<'invalidFile' | 'incomplete' | null>(null)
  const restoreButtonRef = useRef<HTMLButtonElement>(null)
  const [isImporting, setIsImporting] = useState(false)
  const [pendingImport, setPendingImport] = useState<{
    fileName: string
    payload: ParsedLocalBackup
    takenAt: number | null
    backupCounts: BackupCounts
    deviceCounts: BackupCounts | null
  } | null>(null)
  const [importStep, setImportStep] = useState<'saving' | 'restoring' | null>(null)
  const [discoveryResetDone, setDiscoveryResetDone] = useState(false)
  const discoveryReset = useDiscoveryReset()
  const importInputRef = useRef<HTMLInputElement | null>(null)

  useLayoutEffect(() => {
    // Wait for React to re-enable the trigger after the file check.
    if (!backupError || checkingBackup) return
    if (document.activeElement === document.body || document.activeElement === importInputRef.current) {
      restoreButtonRef.current?.focus()
    }
  }, [backupError, checkingBackup])

  const {
    setLanguage,
    uiAnimationsEnabled,
    setUiAnimationsEnabled,
    numberAnimationsEnabled,
    setNumberAnimationsEnabled,
    defaultCurrency,
    setDefaultCurrency,
    weatherAutoLocationEnabled,
    setWeatherAutoLocationEnabled,
    weatherManualCity,
    setWeatherManualCity,
    weatherTemperatureUnit,
    setWeatherTemperatureUnit,
    focusCompletionSoundEnabled,
    setFocusCompletionSoundEnabled,
    neteaseExperimentalPlaybackConfirmed,
    neteaseExperimentalPlaybackEnabled,
    setNeteaseExperimentalPlaybackConfirmed,
    setNeteaseExperimentalPlaybackEnabled,
    taskReminderEnabled,
    setTaskReminderEnabled,
    taskReminderLeadMinutes,
    setTaskReminderLeadMinutes,
  } = usePreferences()

  const [manualCityInput, setManualCityInput] = useState(weatherManualCity)
  const playbackRef = useRef<HTMLButtonElement>(null)
  const [pendingNeteaseExperimentalToggle, setPendingNeteaseExperimentalToggle] = useState(false)
  const [manualCityOpen, setManualCityOpen] = useState(false)
  const [manualCityHasPendingSelection, setManualCityHasPendingSelection] = useState(false)
  const [manualCityRemoteSearch, setManualCityRemoteSearch] = useState<{ query: string; suggestions: CitySuggestion[] }>({
    query: '',
    suggestions: [],
  })
  const [manualCityActiveIndex, setManualCityActiveIndex] = useState(-1)
  const [personalApiKeys, setPersonalApiKeys] = useState<Record<PersonalApiKeyService, string>>(() => ({
    tmdb: readPersonalApiKey('tmdb'),
    twelveData: readPersonalApiKey('twelveData'),
  }))
  const [configuredKeys, setConfiguredKeys] = useState(() => ({
    tmdb: Boolean(personalApiKeys.tmdb),
    twelveData: Boolean(personalApiKeys.twelveData),
  }))

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setPageEntered(true))
    return () => window.cancelAnimationFrame(frame)
  }, [])

  useEffect(() => {
    const accountId = getAuth()?.user?.id
    if (!isLoggedIn || typeof accountId !== 'string') {
      setSyncConflicts([])
      return
    }
    let active = true
    void listSyncConflicts(accountId).then((items) => {
      if (active) setSyncConflicts(items)
    })
    return () => { active = false }
  }, [isLoggedIn, syncState?.updatedAt])

  useEffect(() => {
    dashboardRepo.get().then((stored) => {
      setDashboard(stored)
      // The applied theme comes from the local (synced) preference, so the
      // selector must mirror it. dashboard.themeOverride is a legacy mirror
      // that new layouts seed with 'light' — reading it first made Settings
      // show "Light" while the app was actually dark.
      const storedPreference = readStoredThemePreference()
      if (storedPreference) {
        setTheme(storedPreference)
        return
      }
      const override = stored?.themeOverride
      setTheme(override === 'light' || override === 'dark' ? override : 'system')
    })
  }, [])

  const legalDocumentKey = useMemo<LegalDocumentKey | null>(() => {
    if (location.pathname === ROUTES.SETTINGS_LEGAL_PRIVACY) return 'privacy-policy'
    if (location.pathname === ROUTES.SETTINGS_LEGAL_TERMS) return 'terms-of-service'
    return null
  }, [location.pathname])

  const isLegalSection = location.pathname === LEGAL_ROOT_PATH || legalDocumentKey !== null
  const resolvedSection: SettingsSection = isLegalSection ? 'legal' : activeSection
  const [showAllSections, setShowAllSections] = useState(false)
  const { listRef, railRef, orientation } = useSettingsNavigation(resolvedSection, language)
  const legalDocument = legalDocumentKey ? LEGAL_DOCUMENTS[language][legalDocumentKey] : null
  const syncStatusLabel = !cloudSyncEnabled
    ? t('settings.data.sync.status.paused')
    : syncState ? t(`settings.data.sync.status.${syncState.status}`) : t('settings.data.sync.status.idle')
  const lastSyncedLabel = syncState?.lastCloudConfirmedAt && syncState.cloudConfirmedAccountId === getAuth()?.user?.id
    ? `${language === 'zh' ? '最近云端确认：' : 'Last cloud confirmation: '}${new Date(syncState.lastCloudConfirmedAt).toLocaleString(appIntlLocale())}`
    : (language === 'zh' ? '尚未获得云端确认' : 'Awaiting cloud confirmation')


  // A mouse activation can fire both pointer and focus callbacks before the route commits.
  const pendingSection = useRef<SettingsSection | null>(null)
  useEffect(() => { pendingSection.current = null }, [location.key])
  const openSection = (section: SettingsSection) => {
    if (section === resolvedSection || section === pendingSection.current) return
    pendingSection.current = section
    if (section === 'legal') {
      navigate(LEGAL_ROOT_PATH)
      return
    }
    const params = new URLSearchParams(location.search)
    if (section === 'appearance') params.delete('section')
    else params.set('section', section)
    navigate({ pathname: ROUTES.SETTINGS, search: params.toString() }, { replace: !isLegalSection })
  }

  const savePersonalApiKey = (service: PersonalApiKeyService) => {
    writePersonalApiKey(service, personalApiKeys[service])
    const saved = readPersonalApiKey(service)
    setPersonalApiKeys((current) => ({ ...current, [service]: saved }))
    setConfiguredKeys(current => ({ ...current, [service]: Boolean(saved) }))
    toast.push({ variant: 'success', message: t('settings.integrations.saved') })
  }

  const removePersonalApiKey = (service: PersonalApiKeyService) => {
    clearPersonalApiKey(service)
    setConfiguredKeys(current => ({ ...current, [service]: false }))
    setPersonalApiKeys((current) => ({ ...current, [service]: '' }))
    toast.push({ variant: 'success', message: t('settings.integrations.removed') })
  }

  const themeHelp = useMemo(() => {
    if (theme === 'system') return t('settings.theme.systemHelp')
    return t('settings.theme.forceHelp', { theme: t(theme === 'dark' ? 'settings.theme.dark' : 'settings.theme.light').toLowerCase() })
  }, [theme, t])
  const resolvedThemeMode = useMemo(() => (theme === 'system' ? resolveTheme() : theme), [theme])

  const saveThemeOverride = async (next: ThemeSelection) => {
    // Apply intent immediately; a slow legacy dashboard write must not replace
    // a newer choice made with the sidebar control while it was pending.
    writeStoredThemePreference(next)
    applyTheme(resolveTheme(next))
    void syncedPreferencesRepo.persistFromLocal()
    const themeOverride = next === 'system' ? null : next
    const stored = (await dashboardRepo.get()) ?? dashboard
    const items = stored?.items ?? []
    const updated = await dashboardRepo.upsert({ items, themeOverride })
    setDashboard(updated)

  }

  useEffect(() => {
    const handleSyncedPreferencesUpdated = () => {
      setLayoutLocked(readLayoutLocked())
      const storedPreference = readStoredThemePreference()
      setTheme(storedPreference ?? 'system')
    }
    window.addEventListener(SYNCED_PREFERENCES_UPDATED_EVENT, handleSyncedPreferencesUpdated)
    return () => window.removeEventListener(SYNCED_PREFERENCES_UPDATED_EVENT, handleSyncedPreferencesUpdated)
  }, [])

  useEffect(() => subscribeTheme(() => {
    setTheme(readStoredThemePreference() ?? 'system')
  }), [])

  useEffect(() => {
    if (!themePackPreview) {
      clearThemePackPreview()
      return
    }
    applyThemePackPreview(themePackPreview, resolvedThemeMode)
  }, [resolvedThemeMode, themePackPreview])

  useEffect(() => {
    const handleBeforeModeToggle = () => {
      // A rapid round trip can change system -> explicit light/dark without
      // changing the final applied colour, so subscribeTheme alone is not enough.
      const pendingPreference = readStoredThemePreference()
      if (pendingPreference) setTheme(pendingPreference)
      if (!themePackPreview) return
      clearThemePackPreview()
      setThemePackPreview(null)
      setThemePackSelection('theme-a')
    }

    window.addEventListener(THEME_BEFORE_MODE_TOGGLE_EVENT, handleBeforeModeToggle)
    return () => {
      window.removeEventListener(THEME_BEFORE_MODE_TOGGLE_EVENT, handleBeforeModeToggle)
    }
  }, [themePackPreview])

  useEffect(() => {
    return () => {
      clearThemePackPreview()
    }
  }, [])

  const localCitySuggestions = useMemo(() => buildLocalSuggestions(manualCityInput), [manualCityInput])
  const shouldShowManualCitySuggestions = !weatherAutoLocationEnabled && normalizeQuery(manualCityInput).length >= MIN_CITY_QUERY_LENGTH
  const shouldFetchRemoteSuggestions = shouldShowManualCitySuggestions && localCitySuggestions.length < MAX_CITY_SUGGESTIONS

  useEffect(() => {
    if (!shouldFetchRemoteSuggestions) return

    const controller = new AbortController()
    const timeoutId = window.setTimeout(() => {
      void searchRemoteCitySuggestions(manualCityInput, controller.signal)
        .then((results) => setManualCityRemoteSearch({ query: manualCityInput, suggestions: results }))
        .catch(() => setManualCityRemoteSearch({ query: manualCityInput, suggestions: [] }))
    }, 220)

    return () => {
      window.clearTimeout(timeoutId)
      controller.abort()
    }
  }, [manualCityInput, shouldFetchRemoteSuggestions])

  const manualCitySuggestions = useMemo(() => {
    const normalizedCurrentQuery = normalizeQuery(manualCityInput)
    const normalizedRemoteQuery = normalizeQuery(manualCityRemoteSearch.query)
    const remoteSuggestions =
      shouldFetchRemoteSuggestions && normalizedCurrentQuery === normalizedRemoteQuery
        ? manualCityRemoteSearch.suggestions
        : []

    const seen = new Set<string>()
    return [...localCitySuggestions, ...remoteSuggestions]
      .sort((a, b) => b.score - a.score)
      .filter((item) => {
        const key = normalizeQuery(item.label)
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      .slice(0, MAX_CITY_SUGGESTIONS)
  }, [localCitySuggestions, manualCityInput, manualCityRemoteSearch, shouldFetchRemoteSuggestions])

  const resolvedActiveIndex =
    manualCityActiveIndex >= 0 && manualCityActiveIndex < manualCitySuggestions.length
      ? manualCityActiveIndex
      : manualCitySuggestions.length > 0
        ? 0
        : -1

  const cityListVisible = manualCityOpen && shouldShowManualCitySuggestions
  const activeCityId = cityListVisible && resolvedActiveIndex >= 0 ? `manual-city-option-${resolvedActiveIndex}` : undefined
  useEffect(() => {
    if (activeCityId) document.getElementById(activeCityId)?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' })
  }, [activeCityId, manualCityInput])

  const applyManualCitySuggestion = (suggestion: CitySuggestion) => {
    setManualCityInput(suggestion.label)
    setWeatherManualCity(suggestion.searchValue)
    setManualCityHasPendingSelection(false)
    setManualCityOpen(false)
    setManualCityActiveIndex(-1)
  }

  const commitManualCityInput = () => {
    const committed = manualCityInput.trim()
    setManualCityHasPendingSelection(false)
    setManualCityOpen(false)
    setManualCityActiveIndex(-1)

    if (!committed) {
      setManualCityInput('')
      setWeatherManualCity('')
      return
    }

    setManualCityInput(committed)
    setWeatherManualCity(committed)
  }

  const [showDataSafety, setShowDataSafety] = useState(false)

  const resetApp = async () => {
    let wipeAttempted = false
    setIsResetting(true)
    try {
      await prepareLocalDataRemoval(true)
      pauseSymbolicSyncForReset()
      // If signed in, wipe the server copy FIRST. Otherwise the next sync cycle
      // after the local reset pulls every "old" row back down and the user sees
      // their reset undone. Bail loudly on failure rather than silently leaving
      // local + server out of sync.
      if (getAuth()?.user) {
        try {
          wipeAttempted = true
          await wipeServerData()
        } catch (err) {
          throw new Error(
            language === 'zh'
              ? `云端数据清除失败，已中止重置（本地数据未改动）：${err instanceof Error ? err.message : '未知错误'}`
              : `Failed to wipe cloud data; reset aborted (local data untouched): ${err instanceof Error ? err.message : 'Unknown error'}`,
          )
        }
      }
      await clearLocalUserData(true)
      requestCrossTabDbReset()
      localStorage.clear()
      sessionStorage.clear()
      window.location.reload()
    } catch (error) {
      setShowDataSafety(true)
      if (wipeAttempted) {
        try { await recoverAfterInterruptedReset(); void syncNow() }
        catch { /* The confirmation was invalidated; the retained data remains available for export. */ }
      }
      resumeSymbolicSyncAfterResetFailure()
      toast.push({
        variant: 'error',
        message: error instanceof Error
          ? (error.message === 'local_data_not_cloud_confirmed' ? (language === 'zh' ? '重置已暂停：请先核对同步或导出本机备份。' : 'Reset paused. Review sync or export a device backup first.') : error.message)
          : (language === 'zh' ? '重置失败，请稍后重试。' : 'Reset failed. Please try again.'),
      })
    } finally {
      setIsResetting(false)
    }
  }

  const backupTableNames = useMemo(() => Object.values(TABLES), [])

  const buildCurrentBackup = async () => createBackupDownload(await exportLocalBackup({
    db: createTableDatabaseAdapter(db, backupTableNames),
    storage: createBrowserStorageAdapter(window.localStorage),
    tableNames: backupTableNames,
    dbName: DB_NAME,
    dbVersion: DB_VERSION,
  }))

  const exportBackup = async () => {
    setIsExporting(true)
    try {
      downloadBackupFile(await buildCurrentBackup())
      toast.push({ variant: 'success', message: t('settings.data.export.success') })
    } catch (error) {
      toast.push({ variant: 'error', message: t(error instanceof IncompleteBackupError
        ? 'settings.data.export.incomplete' : 'settings.data.export.failed') })
    } finally {
      setIsExporting(false)
    }
  }

  const downloadSyncConflict = (item: SyncConflictRecord) => {
    const file = new Blob([JSON.stringify(item, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = `focusgo-conflict-${item.id}.json`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
  }

  const reviewSyncConflict = async (item: SyncConflictRecord) => {
    if (item.accountId === getAuth()?.user?.id && await markSyncConflictReviewed(item.accountId, item.id)) {
      setSyncConflicts((items) => items.map((current) => current.id === item.id
        ? { ...current, resolvedAt: Date.now() }
        : current))
      void syncNow()
    }
  }

  const deletionLabel = (entityType: string, document: Record<string, unknown>) => {
    if (document._deleted === true) {
      return entityType === 'notes' ? t('settings.data.sync.conflicts.permanent') : t('notes.trash.deleted')
    }
    return entityType === 'notes' && document.deletedAt ? t('settings.data.sync.conflicts.trashed') : ''
  }

  const conflictDetails = (document: Record<string, unknown>, peer: Record<string, unknown>) => {
    const lines: string[] = []
    if (document.pinned && !peer.pinned) lines.push(t('tasks.drawer.pinned'))
    if (Array.isArray(document.tags) && document.tags.length && JSON.stringify(document.tags) !== JSON.stringify(peer.tags)) {
      lines.push(t('modules.note.tagTitle') + ' · ' + document.tags.join(', '))
    }
    for (const [field, label] of [
      ['reminderAt', 'tasks.drawer.reminder'],
      ['reminderFiredAt', 'settings.data.sync.conflicts.reminded'],
      ['reminderSnoozedUntil', 'tasks.reminder.snooze'],
    ] as const) {
      const value = document[field]
      if (typeof value === 'number' && value !== peer[field]) lines.push(t(label) + ' · ' + new Date(value).toLocaleString(appIntlLocale()))
    }
    return lines.join('\n')
  }

  const openRecoveredNote = async (item: SyncConflictRecord) => {
    if (!item.restoredEntityId || item.accountId !== getAuth()?.user?.id) return
    const note = await db.notes.get(item.restoredEntityId).catch(() => undefined)
    if (item.accountId !== getAuth()?.user?.id) return
    if (!note || note.deletedAt) {
      toast.push({ variant: 'info', message: t('settings.data.sync.conflicts.unavailable') })
      return
    }
    navigate(buildNoteDetailRoute(note.id))
  }

  const restoreSyncConflict = async (item: SyncConflictRecord) => {
    const accountId = getAuth()?.user?.id
    if (typeof accountId !== 'string' || item.accountId !== accountId || restoringConflictId) return
    setRestoringConflictId(item.id)
    try {
      const restoredEntityId = await restoreNoteConflictAsCopy(
        accountId,
        item.id,
        t('notes.trash.untitled'),
        t('settings.data.sync.conflicts.copySuffix'),
      )
      setSyncConflicts((items) => items.map((current) => current.id === item.id
        ? { ...current, restoredEntityId, resolvedAt: Date.now() }
        : current))
      toast.push({ variant: 'success', message: t('settings.data.sync.conflicts.restored') })
      void syncNow()
    } catch (error) {
      console.error('[sync] restore conflict copy failed', error)
      toast.push({ variant: 'error', message: t('settings.data.sync.conflicts.restoreFailed') })
    } finally {
      setRestoringConflictId(null)
    }
  }

  const onImportFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || checkingBackup || isImporting) return

    setCheckingBackup(true)
    setBackupError(null)
    try {
      const backup = await readBackupFile(file, backupTableNames)
      const { createdAt, counts } = summarizeBackup(backup)
      const deviceCounts = await countLocalData(db).catch(() => null)
      setPendingImport({ fileName: file.name, payload: backup, takenAt: createdAt, backupCounts: counts, deviceCounts })
    } catch (error) {
      setBackupError(error instanceof IncompleteBackupError ? 'incomplete' : 'invalidFile')
    } finally {
      setCheckingBackup(false)
    }
  }

  const comparisonRows = pendingImport ? BACKUP_SUMMARY_KINDS.filter(({ kind }) =>
    pendingImport.backupCounts[kind] > 0 || (pendingImport.deviceCounts?.[kind] ?? 0) > 0
  ) : []
  const hasFewerRecords = pendingImport && comparisonRows.some(({ kind }) =>
    pendingImport.backupCounts[kind] < (pendingImport.deviceCounts?.[kind] ?? 0)
  )

  const confirmImport = async () => {
    if (!pendingImport || isImporting) return

    setIsImporting(true)
    // A copy of what is here now goes to Downloads first. If that can't be made, nothing is overwritten.
    setImportStep('saving')
    try {
      const safety = await buildCurrentBackup()
      downloadBackupFile({ ...safety, fileName: safety.fileName.replace('focus-go-backup-', 'focus-go-before-restore-') })
    } catch (error) {
      toast.push({ variant: 'error', message: t(error instanceof IncompleteBackupError
        ? 'settings.data.export.incomplete' : 'settings.data.import.safetyFailed') })
      setIsImporting(false)
      setImportStep(null)
      return
    }
    setImportStep('restoring')
    try {
      await importLocalBackup(pendingImport.payload, {
        db: createTableDatabaseAdapter(db, backupTableNames),
        storage: createBrowserStorageAdapter(window.localStorage),
        tableNames: backupTableNames,
      })
      await restampLocalSnapshotForRestore()
      await resetRxdbSyncDatabase()
      // Repopulate blob cache from the backup so the client-side fallback works
      // when the server reports blobs as missing during the next pull.
      // replaceTables() clears every table including sync_blob_cache; this restores it.
      if ('blobs' in pendingImport.payload) {
        const blobCacheTimestamp = Date.now()
        const blobEntries = Object.values(pendingImport.payload.blobs).map((blob) => ({
          ...blob,
          createdAt: blobCacheTimestamp,
          updatedAt: blobCacheTimestamp,
        }))
        if (blobEntries.length > 0) await db.syncBlobCache.bulkPut(blobEntries)
      }
      const now = Date.now()
      await db.syncState.put({
        id: 'cloud-sync',
        status: 'idle',
        lastPulledAt: null,
        lastPushedAt: null,
        lastError: null,
        firstSyncResolved: true,
        pendingFirstSync: false,
        pendingEntityPush: false,
        pendingBlobPush: false,
        missingBlobPull: false,
        migrationVersion: 3,
        restoreIntegrityStatus: 'ready',
        pendingLocalRecordCount: 0,
        pendingRemoteRecordCount: 0,
        createdAt: now,
        updatedAt: now,
      })
      // Let the browser take over the safety download before the page goes away.
      await new Promise((resolve) => window.setTimeout(resolve, 1200))
      window.location.reload()
    } catch {
      toast.push({ variant: 'error', message: t('settings.data.import.failed') })
      setIsImporting(false)
      setImportStep(null)
      setPendingImport(null)
    }
  }

  return (
    <div className="settings-page relative h-full min-h-0 p-3 sm:p-4 lg:p-6">
      <div className="relative z-10 flex h-full min-h-0 flex-col gap-5">
        <motion.header
          initial={pageEntered ? { opacity: 0, y: -16 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: DURATION.slow, ease: EASE.emphasized }}
          className="settings-page__header flex flex-wrap items-end justify-between gap-4 rounded-xl bg-background/20 p-5 shadow-lg backdrop-blur"
        >
          <h1 className="page-title text-foreground">{t('settings.pageTitle')}</h1>
        </motion.header>

        <Tabs orientation={orientation} value={resolvedSection} onValueChange={(value) => openSection(value as SettingsSection)} className="settings-page__layout grid min-h-0 flex-1 gap-4 xl:grid-cols-[280px_minmax(0,1fr)]">
          <Card ref={railRef} className="settings-page__navigation h-full min-h-0 bg-background/20 shadow-xl backdrop-blur dark:border-transparent">
            <CardContent className="settings-page__nav-body p-3" data-all={showAllSections}>
              <TabsList ref={listRef}
                onKeyDownCapture={event => {
                  // Radix moves focus after the event. Reveal every target before that move.
                  if (orientation === 'horizontal' && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) setShowAllSections(true)
                }}
                aria-label={t('settings.modulesTitle')} className="settings-nav h-auto w-full flex-col items-stretch gap-1 bg-transparent p-0">
                <ActiveIndicator />
                {SECTION_META_KEYS.map(({ key, icon: Icon, titleKey, hintKey }) => (
                  <TabsTrigger
                    key={key}
                    value={key}
                    title={t(hintKey)}
                    onClick={() => setShowAllSections(false)}
                    className="settings-page__nav-item relative h-auto min-h-11 w-full justify-start gap-3 rounded-xl px-3 py-2 text-left"
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="text-sm font-semibold">{t(titleKey)}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
              <button type="button" className="settings-page__all" data-auth-preview-allowed="true"
                aria-expanded={showAllSections} onClick={() => setShowAllSections(previous => !previous)}>
                {language === 'zh' ? (showAllSections ? '收起' : '全部') : showAllSections ? 'Less' : 'All'}
                <ChevronDown size={15} aria-hidden />
              </button>
            </CardContent>
          </Card>

          <Card className="settings-page__content flex h-full min-h-0 flex-col bg-background/20 shadow-xl backdrop-blur dark:border-transparent">
            {SECTION_META_KEYS.map(({ key }) => key === resolvedSection ? (
              <TabsContent key={key} value={key} className="mt-0 min-h-0 flex-1">
                <ScrollArea key={legalDocumentKey} className="h-full min-h-0">
                  <div className="p-5 md:p-6">
                    <div className="space-y-4">
                      {resolvedSection === 'legal' ? (
                        legalDocument ? (
                          <div data-auth-preview-allowed="true"><LegalDocumentView
                            title={legalDocument.title}
                            summary={language === 'zh'
                              ? legalDocumentKey === 'terms-of-service' ? '服务范围、内容权利与授权' : '账号、内容与可选功能的数据处理说明'
                              : legalDocument.summary}
                            historyLink={<a className="inline-flex items-center gap-1 underline-offset-4 hover:underline"
                              href={policyUrl(legalDocumentKey!, language)} target="_blank" rel="noreferrer">
                              {language === 'zh' ? '查看历史版本' : 'Version history'}
                              <ExternalLink size={14} aria-hidden />
                              <span className="sr-only">{language === 'zh' ? '（新窗口）' : ' (opens in a new window)'}</span>
                            </a>}
                            updatedAt={t('settings.legal.updatedAt', { date: legalDocument.updatedAt })}
                            sections={legalDocument.sections}
                            backLabel={t('settings.legal.back')}
                            onBack={() => navigate(LEGAL_ROOT_PATH)}
                          /></div>
                        ) : (
                          <motion.div
                            className="space-y-4"
                            initial={{ opacity: 0, y: 18 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: DURATION.slow, ease: EASE.emphasized }}
                          >
                            <h2 className="type-section-title">{t('settings.module.legal.title')}</h2>
                            <div className="grid gap-4 lg:grid-cols-2">
                              <LegalEntryCard
                                icon={Shield}
                                title={t('settings.legal.privacy.title')}
                                summary={t('settings.legal.privacy.summary')}
                                onClick={() => navigate(ROUTES.SETTINGS_LEGAL_PRIVACY)}
                              />
                              <LegalEntryCard
                                icon={Scale}
                                title={t('settings.legal.terms.title')}
                                summary={t('settings.legal.terms.summary')}
                                onClick={() => navigate(ROUTES.SETTINGS_LEGAL_TERMS)}
                              />
                            </div>
                            <AnonymousCountsSetting language={language} />
                          </motion.div>
                        )
                      ) : null}

                      {resolvedSection === 'appearance' ? (
                        <>
                          <SettingRow
                            icon={Languages}
                            title={t('settings.language.title')}
                            description={t('settings.language.description')}
                          >
                            <Select value={language} onValueChange={(value) => setLanguage(value as LanguageCode)}>
                              <SelectTrigger aria-label={t('settings.language.title')} className="w-full sm:max-w-[220px]">
                                <SelectValue placeholder={t('settings.language.placeholder')} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="en">{t('settings.language.option.en')}</SelectItem>
                                <SelectItem value="zh">{t('settings.language.option.zh')}</SelectItem>
                              </SelectContent>
                            </Select>
                          </SettingRow>

                          <SettingRow
                            icon={SunMedium}
                            title={t('settings.theme.title')}
                            description={themeHelp}
                          >
                            <Select
                              value={theme}
                              onValueChange={(value) => {
                                const next = value as ThemeSelection
                                setTheme(next)
                                void saveThemeOverride(next)
                              }}
                            >
                              <SelectTrigger aria-label={t('settings.theme.title')} className="w-full sm:max-w-[220px]">
                                <SelectValue placeholder={t('settings.theme.placeholder')} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="system">{t('settings.theme.system')}</SelectItem>
                                <SelectItem value="light">{t('settings.theme.light')}</SelectItem>
                                <SelectItem value="dark">{t('settings.theme.dark')}</SelectItem>
                              </SelectContent>
                            </Select>
                          </SettingRow>

                          <SettingRow
                            icon={Palette}
                            title={t('settings.themePack.title')}
                            description={t('settings.themePack.previewDescription')}
                          >
                            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
                              <Select
                                value={themePackSelection}
                                onValueChange={(value) => {
                                  const next = value as ThemePackId
                                  setThemePackSelection(next)
                                  setThemePackPreview(next)
                                }}
                              >
                                <SelectTrigger aria-label={t('settings.themePack.title')} className="w-full sm:w-[220px]">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="theme-a">{t('settings.themePack.option.a')}</SelectItem>
                                  <SelectItem value="theme-b">{t('settings.themePack.option.b')}</SelectItem>
                                  <SelectItem value="theme-c">{t('settings.themePack.option.c')}</SelectItem>
                                </SelectContent>
                              </Select>
                              {themePackPreview ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  onClick={() => {
                                    clearThemePackPreview()
                                    setThemePackPreview(null)
                                    setThemePackSelection('theme-a')
                                  }}
                                >
                                  {t('settings.themePack.cancelPreview')}
                                </Button>
                              ) : null}
                            </div>
                          </SettingRow>

                          <SettingRow
                            icon={LayoutGrid}
                            title={t('settings.layoutLock.title')}
                            description={t('settings.layoutLock.description')}
                          >
                            <Switch
                              aria-label={t('settings.layoutLock.title')}
                              checked={layoutLocked}
                              onCheckedChange={(checked) => {
                                setLayoutLocked(checked)
                                writeLayoutLocked(checked)
                                void syncedPreferencesRepo.persistFromLocal()
                              }}
                            />
                          </SettingRow>

                          <SettingRow
                            icon={Clock3}
                            title={t('settings.autoPage.title')}
                            description={t('settings.autoPage.description')}
                          >
                            <Switch
                              aria-label={t('settings.autoPage.title')}
                              checked={autoPage}
                              onCheckedChange={(checked) => {
                                setAutoPage(checked)
                                writeAutoPageEnabled(checked)
                              }}
                            />
                          </SettingRow>

                          <SettingRow
                            icon={Waves}
                            title={t('settings.currency.title')}
                            description={t('settings.currency.description')}
                          >
                            <Select value={defaultCurrency} onValueChange={(value) => setDefaultCurrency(value as 'USD' | 'CNY')}>
                              <SelectTrigger aria-label={t('settings.currency.title')} className="w-full sm:max-w-[220px]">
                                <SelectValue placeholder={t('settings.currency.placeholder')} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="USD">USD</SelectItem>
                                <SelectItem value="CNY">CNY</SelectItem>
                              </SelectContent>
                            </Select>
                          </SettingRow>

                          <AmbientSettingsSection />
                        </>
                      ) : null}

                      {resolvedSection === 'experience' ? (
                        <>
                          <InteractionSoundSettings />
                          <SettingRow
                            icon={Sparkles}
                            title={t('settings.experience.uiAnimations.title')}
                            description={t('settings.experience.uiAnimations.description')}
                          >
                            <Switch sound aria-label={t('settings.experience.uiAnimations.title')} checked={uiAnimationsEnabled} onCheckedChange={(checked) => setUiAnimationsEnabled(checked)} />
                          </SettingRow>

                          <SettingRow
                            icon={Hash}
                            title={t('settings.experience.numberAnimations.title')}
                            description={t('settings.experience.numberAnimations.description')}
                          >
                            <Switch sound aria-label={t('settings.experience.numberAnimations.title')} checked={numberAnimationsEnabled} onCheckedChange={(checked) => setNumberAnimationsEnabled(checked)} />
                          </SettingRow>

                          <SettingRow
                            icon={Bell}
                            title={t('settings.experience.completionSound.title')}
                            description={t('settings.experience.completionSound.description')}
                          >
                            <Switch sound aria-label={t('settings.experience.completionSound.title')} checked={focusCompletionSoundEnabled} onCheckedChange={(checked) => setFocusCompletionSoundEnabled(checked)} />
                          </SettingRow>

                          <SettingRow
                            icon={AlertTriangle}
                            title={t('settings.experience.neteaseExperimentalPlayback.title')}
                            description={t('settings.experience.neteaseExperimentalPlayback.description')}
                          >
                            <Switch
                              ref={playbackRef}
                              aria-label={t('settings.experience.neteaseExperimentalPlayback.title')}
                              checked={neteaseExperimentalPlaybackEnabled}
                              onCheckedChange={(checked) => {
                                if (checked && !neteaseExperimentalPlaybackConfirmed) {
                                  setPendingNeteaseExperimentalToggle(true)
                                  return
                                }
                                setNeteaseExperimentalPlaybackEnabled(checked)
                              }}
                            />
                          </SettingRow>

                          <SettingRow
                            icon={Bell}
                            title={t('settings.taskReminders.title')}
                            description={t('settings.taskReminders.description')}
                          >
                            <Switch aria-label={t('settings.taskReminders.title')} checked={taskReminderEnabled} onCheckedChange={(checked) => setTaskReminderEnabled(checked)} />
                          </SettingRow>

                          <DesktopNotificationRow />

                          <WebPushRow />


                          <AlertDialog open={pendingNeteaseExperimentalToggle} onOpenChange={setPendingNeteaseExperimentalToggle}>
                            <AlertDialogContent onCloseAutoFocus={(event) => {
                              event.preventDefault()
                              playbackRef.current?.focus()
                            }}>
                              <AlertDialogHeader>
                                <AlertDialogTitle>{t('settings.experience.neteaseExperimentalPlayback.confirmTitle')}</AlertDialogTitle>
                                <AlertDialogDescription>
                                  {t('settings.experience.neteaseExperimentalPlayback.confirmDescription')}
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>{t('settings.data.import.confirmCancel')}</AlertDialogCancel>
                                <AlertDialogAction
                                  onClick={() => {
                                    setNeteaseExperimentalPlaybackConfirmed(true)
                                    setNeteaseExperimentalPlaybackEnabled(true)
                                    setPendingNeteaseExperimentalToggle(false)
                                  }}
                                >
                                  {t('settings.experience.neteaseExperimentalPlayback.confirmAction')}
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>

                          <SettingRow
                            icon={Lightbulb}
                            title={t('settings.discovery.title')}
                            description={discoveryResetDone ? t('settings.discovery.resetDone') : t('settings.discovery.description')}
                          >
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                discoveryReset()
                                setDiscoveryResetDone(true)
                                setTimeout(() => setDiscoveryResetDone(false), 3000)
                              }}
                            >
                              {t('settings.discovery.reset')}
                            </Button>
                          </SettingRow>

                          <SettingRow
                            icon={AlertTriangle}
                            title={t('settings.reminderLead.title')}
                            description={t('settings.reminderLead.description')}
                          >
                            <Select
                              value={String(taskReminderLeadMinutes)}
                              onValueChange={(value) => setTaskReminderLeadMinutes(Number(value))}
                            >
                              <SelectTrigger aria-label={t('settings.reminderLead.title')} className="w-full sm:max-w-[220px]">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="5">{t('settings.reminderLead.5min')}</SelectItem>
                                <SelectItem value="10">{t('settings.reminderLead.10min')}</SelectItem>
                                <SelectItem value="15">{t('settings.reminderLead.15min')}</SelectItem>
                                <SelectItem value="30">{t('settings.reminderLead.30min')}</SelectItem>
                              </SelectContent>
                            </Select>
                          </SettingRow>
                        </>
                      ) : null}

                      {resolvedSection === 'weather' ? (
                        <>
                          <SettingRow
                            icon={LocateFixed}
                            title={t('settings.weather.autoLocation.title')}
                            description={t('settings.weather.autoLocation.description')}
                          >
                            <Switch aria-label={t('settings.weather.autoLocation.title')} checked={weatherAutoLocationEnabled} onCheckedChange={(checked) => setWeatherAutoLocationEnabled(checked)} />
                          </SettingRow>

                          <motion.div
                            className="space-y-3 rounded-xl bg-background/40 p-4 shadow-sm"
                            initial={{ opacity: 0, y: 18 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: DURATION.slow, delay: 0.05, ease: EASE.emphasized }}
                          >
                            <div>
                              <h3 className="type-label text-foreground">{t('settings.weather.manualCity.title')}</h3>
                              <p className="text-sm text-muted-foreground">{t('settings.weather.manualCity.description')}</p>
                            </div>

                            <div className="flex flex-wrap items-start gap-3">
                            <div className="relative w-full max-w-sm">
                              <Input
                                type="text"
                                aria-label={t('settings.weather.manualCity.title')}
                                value={manualCityInput}
                                placeholder={t('settings.weather.manualCity.placeholder')}
                                disabled={weatherAutoLocationEnabled}
                                role="combobox"
                                aria-expanded={cityListVisible}
                                aria-activedescendant={activeCityId}
                                aria-controls="manual-city-suggestions"
                                aria-autocomplete="list"
                                onFocus={() => {
                                  if (shouldShowManualCitySuggestions) {
                                    setManualCityOpen(true)
                                    setManualCityActiveIndex(0)
                                  }
                                }}
                                onChange={(event) => {
                                  const nextValue = event.target.value
                                  setManualCityInput(nextValue)
                                  setManualCityHasPendingSelection(true)
                                  setManualCityOpen(normalizeQuery(nextValue).length >= MIN_CITY_QUERY_LENGTH)
                                  setManualCityActiveIndex(0)
                                }}
                                onKeyDown={(event) => {
                                  if (weatherAutoLocationEnabled || event.nativeEvent.isComposing || event.keyCode === 229) return
                                  if (!shouldShowManualCitySuggestions) return

                                  if (event.key === 'ArrowDown') {
                                    event.preventDefault()
                                    setManualCityOpen(true)
                                    setManualCityActiveIndex((prev) =>
                                      manualCitySuggestions.length === 0 ? -1 : (prev + 1 + manualCitySuggestions.length) % manualCitySuggestions.length
                                    )
                                    return
                                  }

                                  if (event.key === 'ArrowUp') {
                                    event.preventDefault()
                                    setManualCityOpen(true)
                                    setManualCityActiveIndex((prev) =>
                                      manualCitySuggestions.length === 0 ? -1 : (prev - 1 + manualCitySuggestions.length) % manualCitySuggestions.length
                                    )
                                    return
                                  }

                                  if (event.key === 'Enter' && manualCityOpen && resolvedActiveIndex >= 0) {
                                    event.preventDefault()
                                    const active = manualCitySuggestions[resolvedActiveIndex]
                                    if (active) applyManualCitySuggestion(active)
                                    return
                                  }

                                  if (event.key === 'Enter') {
                                    event.preventDefault()
                                    commitManualCityInput()
                                    return
                                  }

                                  if (event.key === 'Escape') {
                                    event.preventDefault()
                                    setManualCityOpen(false)
                                    setManualCityActiveIndex(-1)
                                  }
                                }}
                                onBlur={() => {
                                  if (manualCityHasPendingSelection) commitManualCityInput()
                                  else {
                                    setManualCityOpen(false)
                                    setManualCityActiveIndex(-1)
                                  }
                                }}
                              />

                              {cityListVisible ? (
                                <div
                                  id="manual-city-suggestions"
                                  role="listbox"
                                  className="mt-2 max-h-[min(16rem,36dvh)] overflow-y-auto overscroll-contain rounded-lg border border-border bg-popover shadow-sm"
                                >
                                    <div className="p-1">
                                      {manualCitySuggestions.map((suggestion, index) => (
                                        <button
                                          key={suggestion.id}
                                          type="button"
                                          id={`manual-city-option-${index}`}
                                          tabIndex={-1}
                                          role="option"
                                          aria-selected={resolvedActiveIndex === index}
                                          className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm transition ${
                                            resolvedActiveIndex === index ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'
                                          }`}
                                          onMouseDown={(event) => event.preventDefault()}
                                          onClick={() => applyManualCitySuggestion(suggestion)}
                                        >
                                          <span>{suggestion.label}</span>
                                          <span className="text-xs text-muted-foreground">
                                            {suggestion.source === 'local' ? t('settings.weather.manualCity.local') : t('settings.weather.manualCity.online')}
                                          </span>
                                        </button>
                                      ))}
                                      {manualCitySuggestions.length === 0 ? (
                                        <p className="px-3 py-2 text-sm text-muted-foreground">{t('settings.weather.manualCity.empty')}</p>
                                      ) : null}
                                    </div>
                                </div>
                              ) : null}
                            </div>

                            {weatherManualCity && !weatherAutoLocationEnabled &&
                              <span className="py-2 text-sm text-muted-foreground">
                                {language === 'zh' ? '已选择' : 'Selected'} · {weatherManualCity}
                              </span>}
                            </div>
                          </motion.div>

                          <SettingRow icon={Thermometer} title={t('settings.weather.temperature.placeholder')}
                            description={language === 'zh' ? '自动定位和手动选择的城市均使用此单位。' : 'Applies to automatic and manual locations.'}>
                            <Select
                              value={weatherTemperatureUnit}
                              onValueChange={(value) => setWeatherTemperatureUnit(value as 'celsius' | 'fahrenheit')}
                            >
                              <SelectTrigger aria-label={t('settings.weather.temperature.placeholder')} className="w-full sm:max-w-[220px]">
                                <SelectValue placeholder={t('settings.weather.temperature.placeholder')} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="celsius">{t('settings.weather.temperature.celsius')}</SelectItem>
                                <SelectItem value="fahrenheit">{t('settings.weather.temperature.fahrenheit')}</SelectItem>
                              </SelectContent>
                            </Select>
                          </SettingRow>
                        </>
                      ) : null}

                      {resolvedSection === 'integrations' ? (
                        <>
                          <motion.div
                            className="rounded-md border border-rule bg-[var(--paper-sunken)] p-4 text-sm text-muted-foreground"
                            initial={{ opacity: 0, y: 16 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: DURATION.medium, ease: EASE.emphasized }}
                          >
                            <p className="font-medium text-foreground">{t('settings.integrations.localOnly.title')}</p>
                            <p className="mt-1 leading-6">{t('settings.integrations.localOnly.description')}</p>
                          </motion.div>

                          <SettingRow
                            icon={KeyRound}
                            title={t('settings.integrations.tmdb.title')}
                            description={<>{language === 'zh' ? '用于影视搜索。粘贴 TMDb v3 密钥。' : 'Paste your TMDb v3 API key to search movies and series.'}{' '}
                              <a className="text-xs font-medium text-primary underline-offset-4 hover:underline" href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer">
                                  {t('settings.integrations.getKey')}
                                </a>
                            </>}
                          >
                            <div className="flex w-full flex-col gap-2 sm:max-w-[420px]">
                              <Input
                                aria-label={t('settings.integrations.tmdb.title')}
                                type="password"
                                autoComplete="off"
                                value={personalApiKeys.tmdb}
                                onChange={(event) => setPersonalApiKeys((current) => ({ ...current, tmdb: event.target.value }))}
                                placeholder={t('settings.integrations.keyPlaceholder')}
                              />
                              <div className="flex flex-wrap items-center gap-2">
                                <Button type="button" size="sm" onClick={() => savePersonalApiKey('tmdb')}>
                                  {t('settings.integrations.save')}
                                </Button>
                                {configuredKeys.tmdb && (
                                <Button type="button" size="sm" variant="outline" onClick={() => removePersonalApiKey('tmdb')}>
                                  {t('settings.integrations.remove')}
                                </Button>
                                )}
                              </div>
                            </div>
                          </SettingRow>

                          <SettingRow
                            icon={KeyRound}
                            title={t('settings.integrations.twelveData.title')}
                            description={<>{t('settings.integrations.twelveData.description')}{' '}
                              <a className="text-xs font-medium text-primary underline-offset-4 hover:underline" href="https://twelvedata.com/account/api-keys" target="_blank" rel="noreferrer">
                                  {t('settings.integrations.getKey')}
                                </a>
                            </>}
                          >
                            <div className="flex w-full flex-col gap-2 sm:max-w-[420px]">
                              <Input
                                aria-label={t('settings.integrations.twelveData.title')}
                                type="password"
                                autoComplete="off"
                                value={personalApiKeys.twelveData}
                                onChange={(event) => setPersonalApiKeys((current) => ({ ...current, twelveData: event.target.value }))}
                                placeholder={t('settings.integrations.keyPlaceholder')}
                              />
                              <div className="flex flex-wrap items-center gap-2">
                                <Button type="button" size="sm" onClick={() => savePersonalApiKey('twelveData')}>
                                  {t('settings.integrations.save')}
                                </Button>
                                {configuredKeys.twelveData && (
                                <Button type="button" size="sm" variant="outline" onClick={() => removePersonalApiKey('twelveData')}>
                                  {t('settings.integrations.remove')}
                                </Button>
                                )}
                              </div>
                            </div>
                          </SettingRow>

                          <SettingRow
                            icon={Shield}
                            title={t('settings.integrations.server.title')}
                            description={t('settings.integrations.server.description')}
                          >
                            <a className="text-sm font-medium text-primary underline-offset-4 hover:underline" href="https://github.com/VelvetAbyss/Focus-Go/blob/main/docs/SELF_HOSTING.md" target="_blank" rel="noreferrer">
                              {t('settings.integrations.server.action')}
                            </a>
                          </SettingRow>
                        </>
                      ) : null}

                      {resolvedSection === 'data' ? (
                        <>
                          {showDataSafety ? <DataSafetyNotice onClose={() => setShowDataSafety(false)} /> : null}
                          <SettingRow
                            icon={Database}
                            title={t('settings.data.sync.title')}
                            description={isLoggedIn ? t('settings.data.sync.description') : t('settings.data.sync.signedOut')}
                          >
                            {!isLoggedIn ? (
                              // Signed out there is nothing to sync with: say so and offer the way in,
                              // instead of an "enabled · idle · never synced" status.
                              <div className="flex w-full flex-col gap-3 sm:items-end">
                                <Button variant="outline" onClick={() => setShowLoginModal(true)}>
                                  {t('auth.signIn')}
                                </Button>
                              </div>
                            ) : (
                            <div className="flex w-full flex-col gap-3 sm:items-end">
                              <label className="flex items-center gap-3 text-sm font-medium">
                                <span>{cloudSyncEnabled ? t('settings.data.sync.enabled') : t('settings.data.sync.disabled')}</span>
                                <Switch
                                  checked={cloudSyncEnabled}
                                  onCheckedChange={(checked) => setCloudSyncEnabled(checked)}
                                  aria-label={t('settings.data.sync.toggle')}
                                />
                              </label>
                              <div className="text-sm text-muted-foreground">{syncAuthRequired ? t('settings.data.sync.authStatus') : syncStatusLabel}</div>
                              <div className="text-xs text-muted-foreground">{lastSyncedLabel}</div>
                              {cloudSyncQuota ? <div className="text-xs text-muted-foreground">{t('settings.data.sync.quota', { used: (cloudSyncQuota.usedBytes / 1024 / 1024).toFixed(1), limit: (cloudSyncQuota.limitBytes / 1024 / 1024).toFixed(0) })}</div> : null}
                              {cloudSyncEnabled && syncState?.status === 'blocked' && syncConflicts.some((item) => item.accountId === getAuth()?.user?.id && !item.resolvedAt) ? (
                                <div className="max-w-[360px] text-right text-xs text-destructive">
                                  {t('settings.data.sync.conflicts.attention', { count: String(syncConflicts.filter((item) => item.accountId === getAuth()?.user?.id && !item.resolvedAt).length) })}
                                </div>
                              ) : cloudSyncEnabled && syncState?.status === 'error' && syncState.lastError ? (
                                <div className="max-w-[360px] text-right text-xs text-destructive">
                                  {syncAuthRequired ? t('settings.data.sync.authRequired') : t('settings.data.sync.error', { message: syncState.lastError })}
                                </div>
                              ) : null}
                              <Button
                                variant="outline"
                                disabled={!syncAuthRequired && (!cloudSyncEnabled || syncState?.status === 'syncing')}
                                onClick={() => { if (syncAuthRequired) setShowLoginModal(true); else void syncNow() }}
                              >
                                {syncAuthRequired ? t('settings.data.sync.signInAgain') : t('settings.data.sync.action')}
                              </Button>
                            </div>
                            )}
                          </SettingRow>

                          {isLoggedIn && syncConflicts.some((item) => item.accountId === getAuth()?.user?.id) ? (
                            <SettingRow
                              icon={AlertTriangle}
                              title={t('settings.data.sync.conflicts.title')}
                              description={t('settings.data.sync.conflicts.description')}
                            >
                              <div className="flex w-full flex-col gap-3">
                                {syncConflicts.filter((item) => item.accountId === getAuth()?.user?.id).map((item) => (
                                  <div key={item.id} data-testid={`sync-conflict-${item.id}`} className="min-w-0 rounded-xl border border-border p-3 text-sm">
                                    <div className="font-medium [overflow-wrap:anywhere]">
                                      {item.entityType === 'tasks' ? t('nav.tasks') : item.entityType === 'notes' ? t('nav.note') : item.entityType}
                                      {' · '}{String(item.localDocument.title || item.remoteDocument.title || item.entityId)}
                                    </div>
                                    <div className="text-xs text-muted-foreground">
                                      {new Date(item.createdAt).toLocaleString(appIntlLocale())} · {item.resolvedAt
                                        ? t('settings.data.sync.conflicts.reviewed')
                                        : t('settings.data.sync.conflicts.pending')}
                                    </div>
                                    {([['local', item.localDocument], ['remote', item.remoteDocument]] as const).map(([side, doc]) => {
                                      const state = deletionLabel(item.entityType, doc)
                                      return state && (
                                        <p key={side} className="mt-1 text-xs font-medium text-tone-urgent">
                                          {t(side === 'local' ? 'settings.data.sync.conflicts.local' : 'settings.data.sync.conflicts.remote')}
                                          {' · '}{state}
                                        </p>
                                      )
                                    })}
                                    <details className="mt-3 border-y border-border/70 py-2">
                                      <summary className="cursor-pointer rounded-sm py-1 text-sm font-medium">{t('settings.data.sync.conflicts.compare')}</summary>
                                      <div className="mt-2 grid gap-3 lg:grid-cols-2">
                                        {([
                                          ['local', item.localDocument, 'settings.data.sync.conflicts.local'],
                                          ['remote', item.remoteDocument, 'settings.data.sync.conflicts.remote'],
                                        ] as const).map(([side, document, titleKey]) => (
                                          <section key={side} className="min-w-0 border-border/70 last:border-t last:pt-3 lg:last:border-l lg:last:border-t-0 lg:last:pl-3 lg:last:pt-0" aria-label={t(titleKey)}>
                                            <h4 className="mb-1 text-sm font-semibold">{t(titleKey)}</h4>
                                            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words font-sans text-sm leading-relaxed" data-testid={`conflict-${side}-preview`}>
                                              {[
                                                conflictDetails(document, side === 'local' ? item.remoteDocument : item.localDocument),
                                                conflictPreview(document, item.entityType),
                                              ].filter(Boolean).join('\n').slice(0, 6000)}
                                            </pre>
                                          </section>
                                        ))}
                                      </div>
                                      <p className="mt-2 text-xs text-muted-foreground">{t('settings.data.sync.conflicts.previewHint')}</p>
                                    </details>
                                    <div className="mt-2 flex flex-wrap gap-2">
                                      <Button variant="outline" size="sm" onClick={() => downloadSyncConflict(item)}>
                                        {t('settings.data.sync.conflicts.download')}
                                      </Button>
                                      {item.entityType === 'notes' && item.localDocument._deleted !== true && !item.restoredEntityId ? (
                                        <Button variant="outline" size="sm" disabled={restoringConflictId !== null} onClick={() => { void restoreSyncConflict(item) }}>
                                          {t('settings.data.sync.conflicts.restoreCopy')}
                                        </Button>
                                      ) : null}
                                      {item.restoredEntityId && item.entityType === 'notes' ? (
                                        <Button variant="outline" size="sm" onClick={() => void openRecoveredNote(item)}>
                                          {t('settings.data.sync.conflicts.openCopy')}
                                        </Button>
                                      ) : null}
                                      {!item.resolvedAt ? (
                                        <Button variant="outline" size="sm" onClick={() => { void reviewSyncConflict(item) }}>
                                          {t('settings.data.sync.conflicts.review')}
                                        </Button>
                                      ) : null}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </SettingRow>
                          ) : null}

                          <SettingRow
                            icon={Database}
                            title={t('settings.data.export.title')}
                            description={t('settings.data.export.description')}
                          >
                            <div className="flex flex-wrap gap-2">
                              <Button variant="outline" disabled={isExporting || isImporting || checkingBackup || isResetting} onClick={() => void exportBackup()}>
                                {t('settings.data.export.zip')}
                              </Button>
                            </div>
                          </SettingRow>

                          <SettingRow
                            icon={Database}
                            title={t('settings.data.import.title')}
                            description={t('settings.data.import.description')}
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <input
                                ref={importInputRef}
                                hidden
                                type="file"
                                accept="application/json,.json,application/zip,.zip"
                                onChange={(event) => void onImportFileChange(event)}
                              />
                              <Button
                                variant="outline"
                                disabled={isExporting || isImporting || checkingBackup || isResetting}
                                ref={restoreButtonRef}
                                aria-busy={checkingBackup}
                                aria-describedby={backupError ? 'backup-error' : undefined}
                                onClick={() => requireAuth(() => importInputRef.current?.click())}
                              >
                                {t(checkingBackup ? 'settings.data.import.reading' : 'settings.data.import.action')}
                              </Button>
                              {backupError && (
                                <p role="alert" id="backup-error" className="restore-compare__warning basis-full">
                                  {t(`settings.data.import.${backupError}`)}
                                </p>
                              )}
                              {isGated && (
                                <span className="text-xs text-muted-foreground">
                                  {language === 'zh' ? '需要登录' : 'Sign in required'}
                                </span>
                              )}
                            </div>
                          </SettingRow>

                          <motion.div
                            className="space-y-4 rounded-xl bg-destructive/5 p-4 shadow-sm ring-1 ring-destructive/20"
                            initial={{ opacity: 0, y: 16 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: DURATION.slow, delay: 0.06, ease: EASE.emphasized }}
                          >
                            <div className="flex items-start gap-3">
                              <AlertTriangle className="mt-0.5 h-5 w-5 text-destructive" />
                              <div>
                                <h3 className="type-label text-foreground">{t('settings.data.danger.title')}</h3>
                                <p className="text-sm text-muted-foreground">{t('settings.data.danger.description')}</p>
                              </div>
                            </div>

                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button variant="outline" className="border-destructive/60 text-destructive hover:bg-destructive/5 hover:text-destructive" disabled={isResetting || isExporting || isImporting || checkingBackup}>
                                  {isResetting ? t('settings.data.resetting') : t('settings.data.reset')}
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent>
                                <AlertDialogHeader>
                                  <AlertDialogTitle>{t('settings.data.resetDialog.title')}</AlertDialogTitle>
                                  <AlertDialogDescription>
                                    {t('settings.data.resetDialog.description')}
                                  </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogCancel>{t('settings.data.resetDialog.cancel')}</AlertDialogCancel>
                                  <AlertDialogAction onClick={() => void resetApp()}>{t('settings.data.resetDialog.confirm')}</AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          </motion.div>

                          <AlertDialog open={pendingImport !== null} onOpenChange={(open) => {
                            if (!open && !isImporting) setPendingImport(null)
                          }}>
                            <AlertDialogContent
                              className="restore-dialog"
                              onCloseAutoFocus={(event) => {
                                event.preventDefault()
                                restoreButtonRef.current?.focus()
                              }}
                            >
                              <AlertDialogTitle>{t('settings.data.import.confirmTitle')}</AlertDialogTitle>
                              {pendingImport && (
                                <div className="restore-compare" tabIndex={0} role="region" aria-label={t('settings.data.import.title')}>
                                  <AlertDialogDescription>{t('settings.data.import.confirmDescription')}</AlertDialogDescription>
                                  <div className="restore-compare__file">
                                    <bdi>{pendingImport.fileName}</bdi>
                                    {pendingImport.takenAt && (
                                      <time dateTime={new Date(pendingImport.takenAt).toISOString()}>
                                        {new Date(pendingImport.takenAt).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' })}
                                      </time>
                                    )}
                                  </div>
                                  {!pendingImport.deviceCounts && (
                                    <p className="restore-compare__warning">{t('settings.data.import.unavailable')}</p>
                                  )}
                                  {hasFewerRecords && (
                                    <p className="restore-compare__warning">{t('settings.data.import.fewer')}</p>
                                  )}
                                  {comparisonRows.length ? (
                                    <table className="restore-compare__table">
                                      <thead>
                                        <tr>
                                          <th scope="col" />
                                          <th scope="col">{t('settings.data.import.compareBackup')}</th>
                                          <th scope="col">{t('settings.data.import.compareDevice')}</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {comparisonRows.map(({ kind }) => {
                                          const backup = pendingImport.backupCounts[kind]
                                          const device = pendingImport.deviceCounts?.[kind]
                                          return (
                                            <tr key={kind} className={device !== undefined && backup < device ? 'is-fewer' : undefined}>
                                              <th scope="row">{t(`settings.data.import.kind.${kind}`)}</th>
                                              <td>{backup}</td>
                                              <td>{device ?? '—'}</td>
                                            </tr>
                                          )
                                        })}
                                      </tbody>
                                    </table>
                                  ) : pendingImport.deviceCounts && (
                                    <p className="restore-compare__note">{t('settings.data.import.noRecords')}</p>
                                  )}
                                  <p className="restore-compare__note">{t('settings.data.import.safetyNote')}</p>
                                </div>
                              )}
                              <AlertDialogFooter className="restore-dialog__actions">
                                <AlertDialogCancel disabled={isImporting}>{t('settings.data.import.confirmCancel')}</AlertDialogCancel>
                                <AlertDialogAction
                                  disabled={isImporting}
                                  onClick={(event) => {
                                    // Stay open while saving and restoring; the page reloads when done.
                                    event.preventDefault()
                                    void confirmImport()
                                  }}
                                >
                                  {importStep === 'saving'
                                    ? t('settings.data.import.stepSaving')
                                    : importStep === 'restoring'
                                      ? t('settings.data.import.stepRestoring')
                                      : t('settings.data.import.confirmAction')}
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </>
                      ) : null}

                      {resolvedSection === 'feedback' ? (
                        <FeedbackForm />
                      ) : null}
                    </div>
                  </div>
                </ScrollArea>
              </TabsContent>
            ) : <TabsContent key={key} value={key} />)}
          </Card>
        </Tabs>
      </div>
      {showLoginModal ? (
        <Suspense fallback={null}>
          <LoginModal onClose={() => setShowLoginModal(false)} />
        </Suspense>
      ) : null}
    </div>
  )
}

export default SettingsRoute
