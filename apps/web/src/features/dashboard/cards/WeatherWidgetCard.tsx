import { WidgetExpandedContext, useWidgetSummary } from '../widgetPresentation'
import { lazy, Suspense, useContext, useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from 'react'
import { ArrowDown, ArrowUp, Cloud, RotateCcw } from 'lucide-react'
import Card from '../../../shared/ui/Card'
import { useMotionPreference } from '../../../shared/prefs/useMotionPreference'
import { usePreferences } from '../../../shared/prefs/usePreferences'
import { useThemeMode } from '../../../shared/theme/useThemeMode'
import { getWeatherIconMeta } from '../../weather/weatherIcons'
import {
  getWeatherSnapshot,
  refreshWeatherRuntime,
  startWeatherRuntime,
  subscribeWeatherRuntime,
} from '../../weather/weatherRuntime'
import { buildSkyParams } from '../../weather/sky/skyModel'
import { tomorrowChange } from '../../weather/tomorrowChange'
import WeatherSky from '../../weather/sky/WeatherSky'
import { useI18n } from '../../../shared/i18n/useI18n'
import '../../weather/weather-card.css'

const WeatherDetail = lazy(() => import('../../weather/WeatherDetail'))

const dayLabel = (index: number) => {
  if (index === 0) return 'weather.today'
  if (index === 1) return 'weather.tomorrow'
  return 'weather.after'
}

const weekdayName = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' })

const roundTemp = (value: number) => Math.round(value)

/** "2026-09-28T18:02" → "18:02" */
const clockOf = (value?: string) => (value ? /T(\d{2}:\d{2})/.exec(value)?.[1] ?? null : null)

/** "Hangzhou, China" → "Hangzhou" — the country repeats on every glance. */
const cityOf = (name?: string) => (name ? name.split(',')[0].trim() : '')

/**
 * Weather as a small window onto the sky: a live three.js sky painted for the
 * condition and the time of day at the location (dawn, day, dusk, night — with
 * the real moon phase), the temperature set in the numeral face, one meta line,
 * and a three-day strip that repaints the sky when you pick a day.
 */
const WeatherWidgetCard = () => {
  const { t, language } = useI18n()
  const theme = useThemeMode()
  const { reduceMotion } = useMotionPreference()
  const expanded = useContext(WidgetExpandedContext)
  const { weatherAutoLocationEnabled, weatherManualCity, weatherTemperatureUnit } = usePreferences()
  const snapshot = useSyncExternalStore(subscribeWeatherRuntime, () =>
    getWeatherSnapshot({ weatherAutoLocationEnabled, weatherManualCity, weatherTemperatureUnit }))
  const [selectedIndex, setSelectedIndex] = useState(0)

  const unitSymbol = weatherTemperatureUnit === 'fahrenheit' ? 'F' : 'C'
  const windUnit = weatherTemperatureUnit === 'fahrenheit' ? 'mph' : 'km/h'

  useEffect(() => {
    const start = () => {
      startWeatherRuntime({
        weatherAutoLocationEnabled,
        weatherManualCity,
        weatherTemperatureUnit,
      })
    }
    const idleId = window.requestIdleCallback?.(start, { timeout: 2500 })
    const timeoutId = idleId === undefined ? window.setTimeout(start, 1200) : null

    return () => {
      if (idleId !== undefined) window.cancelIdleCallback?.(idleId)
      if (timeoutId !== null) window.clearTimeout(timeoutId)
    }
  }, [weatherAutoLocationEnabled, weatherManualCity, weatherTemperatureUnit])

  const rows = useMemo(() => snapshot.data?.days.slice(0, 3) ?? [], [snapshot.data?.days])
  const current = snapshot.data?.current ?? null
  const today = rows[0]
  const isToday = selectedIndex === 0
  const selectedDay = rows[selectedIndex] ?? today
  const code = isToday && current ? current.weatherCode : selectedDay?.weatherCode
  const temperature = isToday && current ? current.temperature : selectedDay?.tempMax
  const meta = typeof code === 'number' ? getWeatherIconMeta(code) : null

  useEffect(() => {
    if (selectedIndex >= rows.length) setSelectedIndex(0)
  }, [rows.length, selectedIndex])

  // Today is drawn at the location's actual hour; other days at midday.
  const sky = useMemo(
    () =>
      buildSkyParams({
        code: code ?? null,
        theme,
        localTime: isToday ? current?.time ?? null : null,
        sunrise: isToday ? today?.sunrise : null,
        sunset: isToday ? today?.sunset : null,
        isDay: isToday ? current?.isDay ?? null : true,
      }),
    [code, theme, isToday, current?.time, current?.isDay, today?.sunrise, today?.sunset],
  )

  // Sunrise or sunset — whichever comes next — rides along the condition.
  const sunEvent = useMemo(() => {
    if (!isToday || !today) return null
    const now = clockOf(current?.time)
    const rise = clockOf(today.sunrise)
    const set = clockOf(today.sunset)
    if (!now || !rise || !set) return null
    if (now < rise) return t('weather.sunrise', { time: rise })
    if (now < set) return t('weather.sunset', { time: set })
    // After dark the useful fact is when the light comes back.
    const tomorrowRise = clockOf(rows[1]?.sunrise)
    return tomorrowRise ? t('weather.sunrise', { time: tomorrowRise }) : null
  }, [current?.time, isToday, rows, t, today])

  // Read this morning, about tomorrow: only when it changes what to wear or carry.
  const tomorrowNote = useMemo(() => {
    const change = tomorrowChange(rows, weatherTemperatureUnit)
    if (!change) return null
    const swing = change.delta < 0
      ? t('weather.tomorrowColder', { n: -change.delta })
      : change.delta > 0 ? t('weather.tomorrowWarmer', { n: change.delta }) : null
    if (swing && change.rain) return `${swing} · ${t('weather.andRain')}`
    return swing ?? t('weather.tomorrowRain')
  }, [rows, t, weatherTemperatureUnit])

  const metaItems: string[] = []
  if (isToday && current) {
    if (typeof current.apparentTemperature === 'number') metaItems.push(t('weather.feelsLike', { t: roundTemp(current.apparentTemperature) }))
    if (typeof current.humidity === 'number') metaItems.push(t('weather.humidity', { n: Math.round(current.humidity) }))
    if (typeof current.windSpeed === 'number') metaItems.push(t('weather.wind', { n: Math.round(current.windSpeed), unit: windUnit }))
  } else if (typeof selectedDay?.precipitationProbability === 'number') {
    metaItems.push(t('weather.precipitation', { n: selectedDay.precipitationProbability }))
  }

  const navigateDays = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const last = rows.length - 1
    let next: number
    switch (event.key) {
      case 'ArrowLeft': next = index === 0 ? last : index - 1; break
      case 'ArrowRight': next = index === last ? 0 : index + 1; break
      case 'Home': next = 0; break
      case 'End': next = last; break
      default: return
    }
    event.preventDefault()
    setSelectedIndex(next)
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus({ preventScroll: true })
  }

  const loadingLabel = language === 'zh' ? '正在获取天气…' : 'Loading weather…'
  const hasData = Boolean(snapshot.data)
  const loading = snapshot.status === 'loading'
  const stale = snapshot.status === 'error' && hasData
  const city = cityOf(snapshot.data?.location.name)
  const place = city === 'Current location'
    ? stale ? (language === 'zh' ? '上次位置' : 'Last location') : (language === 'zh' ? '当前位置' : city)
    : city
  const deniedLabel = language === 'zh' ? '定位未授权' : 'Location access off'
  const staleLabel = language === 'zh' ? '上次预报' : 'Last forecast'
  const emptyLabel = loading
    ? (language === 'zh' ? '加载中…' : 'Loading…')
    : snapshot.locationDenied ? deniedLabel : (language === 'zh' ? '暂不可用' : 'Unavailable')
  const condition = meta ? (language === 'zh' ? meta.labelZh : meta.label) : ''
  const summaryLabel = !hasData ? emptyLabel : stale ? staleLabel : [place, condition].filter(Boolean).join(' · ')

  useWidgetSummary({
    value: typeof temperature === 'number' ? `${Math.round(temperature)}°${unitSymbol}` : undefined,
    detail: summaryLabel,
    shortDetail: hasData && !stale ? place || condition : undefined,
    items: isToday && tomorrowNote && !stale ? [tomorrowNote] : [],
  })

  if (expanded) {
    return (
      <Suspense fallback={<p role="status" className="p-4">{loadingLabel}</p>}>
        <WeatherDetail snapshot={snapshot} unit={weatherTemperatureUnit} />
      </Suspense>
    )
  }

  // Reserve the same numeral space for each day, even across a sign or digit change.
  const digits = Math.max(1, ...rows.map((day, index) =>
    String(roundTemp(index === 0 && current ? current.temperature : day.tempMax)).length))

  return (
    <Card
      className="weather-card dashboard-widget-card--weather"
      data-empty={!hasData || undefined}
      data-has-outlook={Boolean(tomorrowNote) || undefined}
      data-sky={sky.darkSky ? 'dark' : 'light'}
      data-family={sky.family}
      data-phase={sky.phase}
    >
      {hasData && <WeatherSky key={String(reduceMotion)} params={sky} />}

      <div className="weather-card__content">
        <header className="weather-card__head">
          <div className="weather-card__place">
            <p className="weather-card__city" title={stale ? place : snapshot.data?.location.name}>
              {!hasData && <Cloud size={17} aria-hidden />}
              {snapshot.locationDenied ? deniedLabel : place || t('dashboard.widget.weather')}
            </p>
            <p className="weather-card__condition" role="status">
              {snapshot.locationDenied ? (language === 'zh' ? '允许定位或在设置中选城市' : 'Allow access or set a city in Settings') : !hasData ? (loading ? loadingLabel : (language === 'zh' ? '预报暂不可用' : 'Forecast unavailable')) : stale ? (
                language === 'zh' ? '刷新失败 · 上次预报' : 'Showing last forecast'
              ) : meta ? (
                <>
                  <meta.Icon size={13} strokeWidth={1.8} aria-hidden />
                  <span>{condition}</span>
                  {sunEvent ? (
                    <>
                      <span className="weather-card__sep weather-card__sun" aria-hidden>·</span>
                      <span className="weather-card__sun">{sunEvent}</span>
                    </>
                  ) : null}
                  {isToday && tomorrowNote ? (
                    <>
                      <span className="weather-card__sep" aria-hidden>·</span>
                      <span className="weather-card__tomorrow">{tomorrowNote}</span>
                    </>
                  ) : null}
                </>
              ) : null}
            </p>
          </div>
          <button
            type="button"
            className={`weather-card__refresh${snapshot.status === 'loading' ? ' is-loading' : ''}`}
            onClick={() => refreshWeatherRuntime()}
            onPointerUp={(event) => event.currentTarget.blur()}
            aria-label={t('weather.refresh')}
            title={t('weather.refresh')}
            aria-busy={loading}
            disabled={loading}
          >
            <RotateCcw size={13} strokeWidth={1.8} />
            {!hasData && !loading && (language === 'zh' ? '重试' : 'Retry')}
          </button>
        </header>

        {hasData && <section className="weather-card__hero" aria-label={t(dayLabel(selectedIndex))}>
          <p className="weather-card__temp">
            <span className="weather-card__temp-value" key={selectedDay?.date} style={{ minWidth: `${digits}ch` }}>
              {typeof temperature === 'number' ? roundTemp(temperature) : '--'}
            </span>
            <span className="weather-card__temp-unit">°{unitSymbol}</span>
          </p>
          {selectedDay ? (
          <p className="weather-card__meta" key={selectedDay.date}>
            <span className="weather-card__range" aria-label={t('weather.rangeAria', { hi: selectedDay ? roundTemp(selectedDay.tempMax) : '--', lo: selectedDay ? roundTemp(selectedDay.tempMin) : '--' })}>
              <ArrowUp size={11} strokeWidth={2} aria-hidden />
              {selectedDay ? roundTemp(selectedDay.tempMax) : '--'}°
              <ArrowDown size={11} strokeWidth={2} aria-hidden />
              {selectedDay ? roundTemp(selectedDay.tempMin) : '--'}°
            </span>
            {metaItems.map((item) => (
                <span key={item} className="weather-card__meta-item">{item}</span>
            ))}
          </p>
          ) : null}
        </section>}

        {rows.length > 0 ? (
          <div
            className="weather-card__days"
            role="tablist"
            aria-label={t('weather.threeDayForecast')}
            style={{ '--selected-day': selectedIndex, '--day-count': rows.length } as CSSProperties}
          >
            {rows.map((row, index) => {
              const rowCode = index === 0 && current ? current.weatherCode : row.weatherCode
              const rowCondition = index === 0 && current ? current.condition : row.condition
              const RowIcon = getWeatherIconMeta(rowCode).Icon
              const active = selectedIndex === index
              const date = Date.parse(`${row.date}T12:00:00Z`)
              const weekday = language === 'en' && index > 0 && Number.isFinite(date) ? weekdayName.format(date) : null
              return (
                <button
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className="weather-card__day"
                  data-active={active ? 'true' : 'false'}
                  style={{ '--day-index': index } as CSSProperties}
                  key={row.date}
                  tabIndex={active ? 0 : -1}
                  onKeyDown={event => navigateDays(event, index)}
                  onClick={() => setSelectedIndex(index)}
                >
                  <span className="weather-card__day-label">
                    {weekday && index === 1 ? (
                      <>
                        <span className="weather-card__relative">{t('weather.tomorrow')}</span>
                        <span className="weather-card__weekday">{weekday}</span>
                      </>
                    ) : weekday ?? t(dayLabel(index))}
                  </span>
                  <RowIcon size={14} strokeWidth={1.8} aria-label={rowCondition} />
                  <span className="weather-card__day-range">
                    <span className="weather-card__day-hi">{roundTemp(row.tempMax)}°</span>
                    <span className="weather-card__day-lo">{roundTemp(row.tempMin)}°</span>
                  </span>
                </button>
              )
            })}
          </div>
        ) : null}
      </div>
    </Card>
  )
}

export default WeatherWidgetCard
