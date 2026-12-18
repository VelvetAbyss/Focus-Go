import type { BookItem, LifePerson, LifePodcast, LifeSubscription, MediaItem } from '../../../data/models/types'
import type { DailyReviewAnalytics } from './dailyReviewAnalytics'
import { lifeT, type LifeKey, type LifeTranslate } from '../lifeI18n'
import { appIntlLocale } from '../../../shared/i18n/format'

const INK = '#3A3733'
const defaultT: LifeTranslate = (key, values) => lifeT('en', key, values)

const bookStatusConfig = {
  reading: { label: 'Reading', color: 'var(--tone-warn)', bg: 'var(--tone-warn-wash)' },
  finished: { label: 'Finished', color: 'var(--tone-done)', bg: 'var(--tone-done-wash)' },
  'want-to-read': { label: 'Want to Read', color: 'var(--ink-3)', bg: 'var(--paper-sunken)' },
} as const

const mediaStatusConfig = {
  watching: { label: 'Watching', color: 'var(--tone-warn)', bg: 'rgba(122, 106, 158, 0.10)' },
  completed: { label: 'Finished', color: 'var(--tone-done)', bg: 'var(--tone-done-wash)' },
  'want-to-watch': { label: 'Want to Watch', color: 'var(--ink-3)', bg: 'var(--paper-sunken)' },
} as const

const subscriptionPalette = ['#E87070', '#6EAB7A', '#7AADE5', '#E8A85F', '#C07AC0', '#7ABDE5', '#89C0A0', '#D4A06A']
const categoryMap = [
  { match: /netflix|disney|prime|hbo|bilibili|youtube/i, label: 'Entertainment', emoji: '🎬' },
  { match: /spotify|apple music|qq music|网易云/i, label: 'Music', emoji: '🎵' },
  { match: /figma|notion|craft|todoist/i, label: 'Productivity', emoji: '💼' },
  { match: /icloud|dropbox|google one/i, label: 'Cloud & Storage', emoji: '☁️' },
  { match: /read|kindle|udemy|coursera/i, label: 'Learning', emoji: '📚' },
]

const hashValue = (value: string) => value.split('').reduce((sum, char) => sum * 31 + char.charCodeAt(0), 7)
const pickColor = (value: string) => subscriptionPalette[Math.abs(hashValue(value)) % subscriptionPalette.length]
const formatMoney = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, ''))
const currencySymbol = (currency: 'USD' | 'CNY') => (currency === 'CNY' ? '¥' : '$')
const yearlyToMonthly = (item: Pick<LifeSubscription, 'amount' | 'cycle'>) => (item.cycle === 'yearly' ? item.amount / 12 : item.amount)
const formatDate = (value: number) => new Date(value).toLocaleDateString(appIntlLocale(), { month: 'short', day: 'numeric', year: 'numeric' })
const fallbackTaskTitle = (value?: string) => {
  const title = typeof value === 'string' ? value.trim() : ''
  return title || 'Untitled task'
}
const fallbackSubtaskTitle = (value?: string) => {
  const title = typeof value === 'string' ? value.trim() : ''
  return title || 'Untitled subtask'
}
const startOfDay = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate())
const daysBetween = (from: Date, to: Date) => Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / 86400000)
const billingDate = (year: number, month: number, day: number) => new Date(year, month, Math.min(day, new Date(year, month + 1, 0).getDate()))

export const getNextBilling = (item: LifeSubscription, today = new Date()) => {
  if (!item.billingDay) return null
  const current = startOfDay(today)
  const currentYear = current.getFullYear()
  const currentMonth = current.getMonth()
  const month = item.cycle === 'yearly' ? (item.billingMonth ?? currentMonth + 1) - 1 : currentMonth
  let next = billingDate(currentYear, month, item.billingDay)
  if (next < current) next = item.cycle === 'monthly'
    ? billingDate(currentYear, currentMonth + 1, item.billingDay)
    : billingDate(currentYear + 1, month, item.billingDay)
  return { days: daysBetween(current, next), date: next }
}

export const getBillingNotice = (item: LifeSubscription, today = new Date()) => {
  const result = getNextBilling(item, today)
  return result && result.days <= 7 ? result : null
}

export type LibraryPresentationModel = {
  header: { eyebrow: string; title: string; subTitle: string }
  previewRows: Array<{
    id: string
    title: string
    authorLine: string
    coverUrl?: string
    progress: number
    statusLabel: string
    statusColor: string
    statusBg: string
  }>
  stats: { reading: number; done: number }
}

export type MediaPresentationModel = {
  header: { eyebrow: string; title: string; subTitle: string }
  previewRows: Array<{
    id: string
    title: string
    posterUrl?: string
    type: 'movie' | 'tv'
    metaLine: string
    progress: number
    statusLabel: string
    statusColor: string
    statusBg: string
  }>
  stats: { watchingNow: number; completed: number }
}

export type DailyReviewPresentationModel = {
  header: { eyebrow: string; title: string; subTitle: string }
  trend: number[]
  todayMetrics: Array<{ key: string; label: string; value: string | number; accent?: string }>
  detailRanges: Record<
    'week' | 'month',
    {
      summary: Array<{ key: string; label: string; value: string | number; sub?: string }>
      tasks: Array<{ id: string; title: string; completedLabel: string; subtasks: Array<{ id: string; title: string; done: boolean }> }>
    }
  >
}

export type SubscriptionPresentationModel = {
  header: { eyebrow: string; title: string; subTitle: string }
  monthlyTotalLabel: string
  annualTotalLabel: string
  previewRows: Array<{
    id: string
    name: string
    color: string
    emoji: string
    categoryLabel: string
    priceLabel: string
    monthlyLabel: string
    isPaid: boolean
    dueSoonLabel: string | null
  }>
  stats: { activeServices: number; reminders: number; dueSoon: number }
}

export type PodcastPresentationModel = {
  nowPlaying: {
    title: string
    podcastName: string
    duration?: string
    isPlaying: boolean
    source: LifePodcast['source']
    coverColor: string
    coverEmoji: string
    artworkUrl?: string
  } | null
  recentEpisodes: Array<{
    id: string
    title: string
    duration?: string
    coverEmoji: string
  }>
  statsLabel: string
}

export type PeoplePresentationModel = {
  rows: Array<{
    id: string
    name: string
    group: LifePerson['group']
    category?: string
    avatarInitials: string
    avatarColor: string
    secondary: string
    birthdaySoon: boolean
  }>
  statsLabel: string
}

export const buildLibraryPresentationModel = (books: readonly BookItem[], t: LifeTranslate = defaultT, limit = 3): LibraryPresentationModel => ({
  header: { eyebrow: t('life.card.library'), title: t('life.card.library'), subTitle: t('life.card.library') },
  previewRows: books.slice(0, limit).map((book) => ({
    id: book.id,
    title: book.title,
    authorLine: book.authors.join(', ') || t('life.library.unknownAuthor'),
    coverUrl: book.coverUrl,
    progress: book.progress,
    statusLabel: t(book.status === 'want-to-read' ? 'life.library.wantToRead' : book.status === 'finished' ? 'life.library.finished' : 'life.library.reading'),
    statusColor: bookStatusConfig[book.status].color,
    statusBg: bookStatusConfig[book.status].bg,
  })),
  stats: {
    reading: books.filter((book) => book.status === 'reading').length,
    done: books.filter((book) => book.status === 'finished').length,
  },
})

export const buildMediaPresentationModel = (items: readonly MediaItem[], t: LifeTranslate = defaultT, limit = 3): MediaPresentationModel => ({
  header: { eyebrow: t('life.card.media'), title: t('life.card.media'), subTitle: t('life.card.media') },
  previewRows: items.slice(0, limit).map((item) => ({
    id: item.id,
    title: item.title,
    posterUrl: item.posterUrl,
    type: item.mediaType,
    metaLine: [t(item.mediaType === 'tv' ? 'life.media.typeTv' : 'life.media.typeMovie'), `${item.progress}%`, item.releaseDate?.slice(0, 4), item.director || item.cast[0]].filter(Boolean).join(' · '),
    progress: item.progress,
    statusLabel: t(item.status === 'want-to-watch' ? 'life.media.queued' : item.status === 'completed' ? 'life.media.finished' : 'life.media.watching'),
    statusColor: mediaStatusConfig[item.status].color,
    statusBg: mediaStatusConfig[item.status].bg,
  })),
  stats: {
    watchingNow: items.filter((item) => item.status === 'watching').length,
    completed: items.filter((item) => item.status === 'completed').length,
  },
})

const summaryToMetrics = (analytics: DailyReviewAnalytics, t: LifeTranslate) => [
  { key: 'tasks', label: t('life.daily.tasks'), value: analytics.summary.completedTasks },
  { key: 'subtasks', label: t('life.daily.subtasks'), value: analytics.summary.completedSubtasks },
  { key: 'focus', label: t('life.daily.focusMin'), value: analytics.summary.focusMinutes },
  { key: 'diary', label: t('life.daily.diary'), value: analytics.summary.diaryCount ?? 0 },
  { key: 'notes', label: t('life.daily.noteChars'), value: analytics.summary.noteChars },
  { key: 'stay', label: t('life.daily.focusStay'), value: analytics.summary.completedSessions ?? 0 },
] as const

const toDailyTasks = (analytics: DailyReviewAnalytics) =>
  analytics.completedTasks.map((task) => ({
    id: task.id,
    title: fallbackTaskTitle(task.title),
    completedLabel: formatDate(task.completedAt),
    subtasks: task.subtasks.map((subtask) => ({ id: subtask.id, title: fallbackSubtaskTitle(subtask.title), done: subtask.done })),
  }))

export const buildDailyReviewPresentationModel = (
  today: DailyReviewAnalytics,
  week: DailyReviewAnalytics,
  month: DailyReviewAnalytics,
  t: LifeTranslate = defaultT,
): DailyReviewPresentationModel => ({
  header: { eyebrow: t('life.daily.today'), title: t('life.card.dailyReview'), subTitle: t('life.daily.review') },
  todayMetrics: [...summaryToMetrics(today, t)],
  trend: Array.from({ length: 7 }, (_, index) => {
    const day = new Date()
    day.setDate(day.getDate() + index - 6)
    return week.completedTasks.filter(task => new Date(task.completedAt).toDateString() === day.toDateString()).length
  }),
  detailRanges: {
    week: {
      summary: [
        { key: 'tasks', label: t('life.daily.tasks'), value: week.summary.completedTasks },
        { key: 'subtasks', label: t('life.daily.subtasks'), value: week.summary.completedSubtasks },
        { key: 'focus', label: t('life.daily.focusMinutes'), value: week.summary.focusMinutes },
        { key: 'diary', label: t('life.daily.diaryDays'), value: week.summary.diaryCount ?? 0, sub: t('life.daily.last7Days') },
        { key: 'notes', label: t('life.daily.notes'), value: week.summary.noteChars },
        { key: 'stay', label: t('life.daily.focusStay'), value: week.summary.completedSessions ?? 0 },
      ],
      tasks: toDailyTasks(week),
    },
    month: {
      summary: [
        { key: 'tasks', label: t('life.daily.tasks'), value: month.summary.completedTasks },
        { key: 'subtasks', label: t('life.daily.subtasks'), value: month.summary.completedSubtasks },
        { key: 'focus', label: t('life.daily.focusMinutes'), value: month.summary.focusMinutes },
        { key: 'diary', label: t('life.daily.diaryDays'), value: month.summary.diaryCount ?? 0, sub: t('life.daily.last30Days') },
        { key: 'notes', label: t('life.daily.notes'), value: month.summary.noteChars },
        { key: 'stay', label: t('life.daily.focusStay'), value: month.summary.completedSessions ?? 0 },
      ],
      tasks: toDailyTasks(month),
    },
  },
})

export const buildSubscriptionPresentationModel = (items: readonly LifeSubscription[], t: LifeTranslate = defaultT, limit = 3): SubscriptionPresentationModel => {
  const mo = t('life.subscriptions.monthUnit')
  const yr = t('life.subscriptions.yearUnit')
  const monthlyTotals = items.reduce<Record<'USD' | 'CNY', number>>(
    (sum, item) => {
      sum[item.currency] += yearlyToMonthly(item)
      return sum
    },
    { USD: 0, CNY: 0 },
  )
  const annualTotals = items.reduce<Record<'USD' | 'CNY', number>>(
    (sum, item) => {
      sum[item.currency] += item.cycle === 'yearly' ? item.amount : item.amount * 12
      return sum
    },
    { USD: 0, CNY: 0 },
  )

  const formatTotals = (totals: Record<'USD' | 'CNY', number>, suffix: string) =>
    (['USD', 'CNY'] as const)
      .filter((currency) => totals[currency] > 0)
      .map((currency) => `${currencySymbol(currency)}${formatMoney(totals[currency])}`)
      .join(' + ') + suffix

  const previewRows = items.slice(0, limit).map((item) => {
    const category = categoryMap.find((entry) => entry.match.test(item.name))
    const notice = getBillingNotice(item)
    return {
      id: item.id,
      name: item.name,
      color: item.color ?? pickColor(item.name),
      emoji: item.emoji ?? category?.emoji ?? '•',
      categoryLabel: item.category ?? category?.label ?? t('life.subscriptions.other'),
      priceLabel: `${currencySymbol(item.currency)}${formatMoney(item.amount)}${item.cycle === 'yearly' ? yr : mo}`,
      monthlyLabel: `${currencySymbol(item.currency)}${formatMoney(yearlyToMonthly(item))}${mo}`,
      isPaid: item.paymentStatus === 'paid',
      dueSoonLabel: notice ? (notice.days === 0 ? t('life.subscriptions.today') : t('life.subscriptions.inDays', { count: notice.days })) : null,
    }
  })

  return {
    header: { eyebrow: t('life.subscriptions.monthly'), title: t('life.card.subscriptions'), subTitle: t('life.card.subscriptions') },
    monthlyTotalLabel: items.length ? formatTotals(monthlyTotals, ` ${mo}`) : `0 ${mo}`,
    annualTotalLabel: items.length ? formatTotals(annualTotals, ` ${yr}`) : `0 ${yr}`,
    previewRows,
    stats: {
      activeServices: items.length,
      reminders: items.filter((item) => item.reminder).length,
      dueSoon: items.filter((item) => {
        return getBillingNotice(item) !== null
      }).length,
    },
  }
}

const groupColorMap: Record<LifePerson['group'], string> = {
  Family: '#E7C2B8',
  Friends: '#D5C7E8',
  Work: '#BDD3E4',
  Community: '#CBE0C3',
  Other: '#D8CFC7',
}

const daysUntilBirthday = (value?: string) => {
  if (!value) return null
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return null
  const month = Number(match[2])
  const day = Number(match[3])
  const today = new Date()
  const next = new Date(today.getFullYear(), month - 1, day)
  if (next < new Date(today.getFullYear(), today.getMonth(), today.getDate())) next.setFullYear(today.getFullYear() + 1)
  return Math.round((next.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / (24 * 60 * 60 * 1000))
}

export const buildPodcastPresentationModel = (items: readonly LifePodcast[], t: LifeTranslate = defaultT): PodcastPresentationModel => {
  const sorted = [...items].sort((left, right) => right.updatedAt - left.updatedAt)
  const active = sorted.find((item) => item.selectedEpisodeId || item.isPlaying) ?? sorted[0] ?? null
  const activeEpisode = active?.episodes.find((episode) => episode.id === active.selectedEpisodeId) ?? active?.episodes[0] ?? null
  const recentEpisodes = sorted.flatMap((podcast) =>
    podcast.episodes.filter(episode => podcast !== active || episode !== activeEpisode).slice(0, 5).map((episode) => ({
      id: `${podcast.id}:${episode.id}`,
      title: episode.title,
      duration: episode.duration,
      coverEmoji: podcast.coverEmoji ?? '🎙',
    })),
  ).slice(0, 30)

  return {
    nowPlaying: active && activeEpisode
      ? {
          title: activeEpisode.title,
          podcastName: active.name,
          duration: activeEpisode.duration,
          isPlaying: active.isPlaying === true,
          source: active.source,
          coverColor: active.coverColor ?? '#D8C2A6',
          coverEmoji: active.coverEmoji ?? '🎙',
          artworkUrl: active.artworkUrl,
        }
      : null,
    recentEpisodes,
    statsLabel: t('life.podcast.stats', {
      podcasts: items.length,
      episodes: items.reduce((sum, item) => sum + item.episodes.length, 0),
    }),
  }
}

// People groups and project-derived roles are stored as English enum-like
// strings; render the known ones in the app language, pass custom ones through.
const PEOPLE_GROUPS = ['Family', 'Friends', 'Work', 'Community', 'Other']
const PROJECT_ROLES = ['Owner', 'Collaborator', 'Reviewer', 'External']

export const lifeGroupLabel = (group: string, t: LifeTranslate) =>
  PEOPLE_GROUPS.includes(group) ? t(`life.people.groupLabel.${group}` as LifeKey) : group

export const lifeRoleLabel = (role: string | undefined, t: LifeTranslate) =>
  role && PROJECT_ROLES.includes(role) ? t(`life.people.roleLabel.${role}` as LifeKey) : role

export const buildPeoplePresentationModel = (items: readonly LifePerson[], t: LifeTranslate = defaultT): PeoplePresentationModel => {
  const rows = [...items]
    .sort((left, right) => {
      const leftBirthday = daysUntilBirthday(left.birthday) ?? 999
      const rightBirthday = daysUntilBirthday(right.birthday) ?? 999
      if (leftBirthday !== rightBirthday) return leftBirthday - rightBirthday
      return (right.lastInteraction ?? '').localeCompare(left.lastInteraction ?? '')
    })
    .map((person) => {
      const birthdayDelta = daysUntilBirthday(person.birthday)
      const locationLine = [lifeRoleLabel(person.role, t), person.city].filter(Boolean).join(' · ')
      return {
        id: person.id,
        name: person.name,
        group: person.group,
        category: person.category,
        avatarInitials: person.avatarInitials,
        avatarColor: person.avatarColor ?? groupColorMap[person.group],
        secondary: birthdayDelta !== null && birthdayDelta <= 14
          ? birthdayDelta === 0 ? t('life.people.birthdayToday') : t('life.people.birthdayInDays', { days: birthdayDelta })
          : locationLine || (person.lastInteraction ? t('life.people.lastContact', { date: person.lastInteraction }) : t('life.people.noRecentNotes')),
        birthdaySoon: birthdayDelta !== null && birthdayDelta <= 14,
      }
    })

  return {
    rows,
    statsLabel: t('life.people.count', { count: items.length }),
  }
}

export const lifeDesignInk = INK
