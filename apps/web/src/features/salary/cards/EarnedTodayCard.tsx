import { WidgetExpandedContext, useWidgetSummary } from '../../dashboard/widgetPresentation'
import { useContext, useMemo, useState } from 'react'
import Card from '../../../shared/ui/Card'
import { AppNumber } from '../../../shared/ui/AppNumber'
import { useI18n } from '../../../shared/i18n/useI18n'
import { usePreferences } from '../../../shared/prefs/usePreferences'
import { useVisibleInterval } from '../../../shared/hooks/usePageActivity'
import { currencyToSymbol } from '../../../lib/currency'
import { dayStatus, daysUntilDayOff, daysUntilPayday, nextWorkStart } from '../salaryModel'
import { formatMoney, formatRate, formatTimeOfDay, formatWorkDuration, localeOf } from '../salaryFormat'
import { useSalaryState } from '../useSalaryState'
import { useWorkingSalarySettings } from '../cnHolidays'
import { useSettingsDialog } from '../useSettingsDialog'
import { SalarySettingsButton, SalarySetup } from '../SalaryParts'
import { dayGrid } from '../timeGrid'
import GridCanvas from '../GridCanvas'
import { useGridColors } from '../useGridColors'
import type { TimeGridParams } from '../three/gridTypes'
import '../salary.css'

const MONEY_FORMAT = { minimumFractionDigits: 2, maximumFractionDigits: 2 } as const

/** 今日计薪: today's pay so far, rising a second at a time while you work. */
const EarnedTodayCard = () => {
  const { t, language } = useI18n()
  const { defaultCurrency } = usePreferences()
  const { settings: savedSettings } = useSalaryState()
  const symbol = currencyToSymbol(savedSettings?.currency ?? defaultCurrency)
  // Holidays and 调休 change which days pay; computed on the settings with them applied.
  const settings = useWorkingSalarySettings(savedSettings)
  const { openSettings, settingsDialog } = useSettingsDialog()
  const [now, setNow] = useState(() => Date.now())
  const status = settings ? dayStatus(settings, now) : null

  // A tick a second while the number moves; otherwise just often enough to
  // catch the next phase (start of work, end of lunch).
  useVisibleInterval(() => setNow(Date.now()), status?.phase === 'working' ? 1000 : 20_000, {
    enabled: Boolean(settings),
    runOnVisible: true,
  })

  // Today as five-minute cells: worked in ink, now in the pen, lunch crossed out.
  const colors = useGridColors()
  const expanded = useContext(WidgetExpandedContext)
  const gridParams = useMemo<TimeGridParams | null>(() => {
    const grid = settings ? dayGrid(settings, now) : null
    return grid ? { kind: 'day', grid, colors } : null
  }, [colors, now, settings])

  const money = (amount: number) => formatMoney(amount, symbol, language)

  // How far off the things you look forward to: the end of today, the next day off, payday.
  const countdown = (() => {
    if (!settings || !status) return []
    const parts: string[] = []
    if (status.phase === 'working' || status.phase === 'lunch') {
      parts.push(t('salary.countdown.offIn', { duration: formatWorkDuration(Math.max(0, status.end - now) / 1000, t) }))
    }
    const rest = daysUntilDayOff(settings, now)
    if (rest === 1) parts.push(t('salary.countdown.restTomorrow'))
    else if (rest !== null && rest > 1) parts.push(t('salary.countdown.restIn', { n: rest }))
    const pay = daysUntilPayday(settings, now)
    if (pay === 0) parts.push(t('salary.countdown.payToday'))
    else if (pay !== null) parts.push(t('salary.countdown.payIn', { n: pay }))
    return parts
  })()
  const hasShiftCountdown = status?.phase === 'working' || status?.phase === 'lunch'
  const countdownLine = countdown.length > 0 ? (
    <p className="salary-meta salary-earned__countdown">
      {countdown.map((part, index) => (
        <span key={part} className={index === 0 && hasShiftCountdown ? 'salary-earned__shift' : undefined}>
          {index > 0 && <span className="salary-earned__sep"> · </span>}
          {part}
        </span>
      ))}
    </p>
  ) : null

  let body
  if (!settings || !status) {
    body = <SalarySetup body={t('salary.setup.earned')} onSetup={openSettings} />
  } else if (status.phase === 'off') {
    const next = nextWorkStart(settings, now)
    const when = next
      ? `${new Intl.DateTimeFormat(localeOf(language), { weekday: 'short' }).format(next)} ${formatTimeOfDay(next)}`
      : null
    body = (
      <div className="salary-earned salary-earned--off">
        <p className="salary-earned__rest">{t('salary.earned.off')}</p>
        {when ? <p className="salary-meta">{t('salary.earned.nextStart', { when })}</p> : null}
        {countdownLine}
      </div>
    )
  } else {
    const percent = Math.floor(status.progress * 100)
    const duration = formatWorkDuration(status.paidMs / 1000, t)
    const worked = t('salary.earned.worked', { duration })
    const paidMinutes = Math.floor(status.paidMs / 60_000)
    const shortDuration = paidMinutes >= 60 && paidMinutes % 60 !== 0
      ? t('salary.duration.compact', { h: Math.floor(paidMinutes / 60), m: paidMinutes % 60 })
      : duration
    const meta =
      status.phase === 'working'
        ? t('salary.earned.perSecond', { amount: formatRate(status.rate, symbol, language) })
        : status.phase === 'before'
          ? t('salary.earned.startsAt', { time: formatTimeOfDay(status.start) })
          : status.phase === 'lunch'
            ? t('salary.earned.lunch', { time: formatTimeOfDay(status.segments[1]?.[0] ?? status.end) })
            : t('salary.earned.done')
    body = (
      <div className="salary-earned" data-phase={status.phase}>
        <div className="salary-earned__top">
          <div className="salary-earned__figures">
            <p className="salary-earned__amount" data-long={status.earned >= 1000 || undefined} aria-label={t('salary.earned.aria', { amount: money(status.earned) })}>
              <span className="salary-earned__currency" aria-hidden="true">
                {symbol}
              </span>
              <AppNumber value={status.earned} format={MONEY_FORMAT} trend={1} aria-hidden />
            </p>
            {expanded && <p className="salary-meta salary-expected">{t('salary.earned.expected', { amount: money(status.expected) })}</p>}
            <p className="salary-meta">{meta}</p>
            {status.phase !== 'before' && (
              <p className="salary-meta">
                <span className="salary-earned__worked">{worked}</span>
                <span className="salary-earned__duration" title={worked}>{shortDuration}</span>
              </p>
            )}
          </div>
          {expanded && gridParams ? <GridCanvas params={gridParams} className="salary-grid--day" /> : null}
        </div>
        <p className="salary-meta salary-meta--split salary-earned__foot">
          <span className="salary-earned__progress">{t('salary.earned.progress', { percent })}</span>
          <span className="salary-earned__percent" aria-hidden="true">{percent}%</span>
          <span className="salary-earned__meter" aria-hidden="true"><i style={{ width: percent + '%' }} /></span>
          {!expanded && <span>{t('salary.earned.expected', { amount: money(status.expected) })}</span>}
        </p>
        {countdownLine}
      </div>
    )
  }

  useWidgetSummary({ value: status ? money(status.earned) : '—', detail: settings ? countdown.join(' · ') : t('salary.setup.earned') })

  return (
    <Card
      className="dashboard-widget-card salary-card salary-card--earned"
      eyebrow={t('salary.earned.eyebrow')}
      actions={settings ? <SalarySettingsButton onClick={openSettings} /> : undefined}
    >
      {body}
      {settingsDialog}
    </Card>
  )
}

export default EarnedTodayCard
