import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { WorldClockItem } from '../../../shared/prefs/preferences'
import { useMotionPreference } from '../../../shared/prefs/useMotionPreference'
import { paintCity } from './paintCity'
import './daylight.css'

function City({ city, instant, locale }: { city: WorldClockItem; instant: number; locale: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const clock = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        timeZone: city.timeZone,
        hourCycle: 'h23',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [city.timeZone, locale],
  )
  const date = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        timeZone: city.timeZone,
        month: 'short',
        day: 'numeric',
        weekday: 'short',
      }),
    [city.timeZone, locale],
  )
  const name = city.alias || city.label.split(',')[0]
  const latest = useRef(instant)
  useLayoutEffect(() => {
    latest.current = instant
    if (ref.current) paintCity(ref.current, city, new Date(instant))
  }, [instant, city])
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => paintCity(canvas, city, new Date(latest.current)))
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [city])
  return (
    <div className="wc-portrait">
      <canvas aria-hidden ref={ref} />
      <span title={city.label}>{name}</span>
      <time dateTime={new Date(instant).toISOString()}>{clock.format(instant)}</time>
      <small>{date.format(instant)}</small>
    </div>
  )
}
type Props = {
  items: WorldClockItem[]
  start: number
  at: number
  locale: string
  onChange: (at: number | null) => void
}
const steps = 288
const interval = 300000
export function DaylightView({ items, start, at, locale, onChange }: Props) {
  const { reduceMotion } = useMotionPreference()
  const zh = locale === 'zh-CN'
  const drag = useRef<{ x: number; value: number } | null>(null)
  const [playing, setPlaying] = useState(false)
  const index = Math.max(0, Math.min(steps, Math.round((at - start) / interval)))
  const begin = useRef(0)
  const homeTime = useMemo(
    () => new Intl.DateTimeFormat(locale, { hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }),
    [locale],
  )
  useEffect(() => {
    if (!playing || reduceMotion) return
    const started = performance.now()
    let tick = 0
    const timer = setInterval(() => {
      tick = Math.floor((performance.now() - started) / 45)
      onChange(start + ((begin.current + tick) % steps) * interval)
      if (tick >= steps) {
        onChange(start + begin.current * interval)
        setPlaying(false)
      }
    }, 45)
    const pause = () => {
      if (document.hidden) setPlaying(false)
    }
    document.addEventListener('visibilitychange', pause)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', pause)
    }
  }, [start, onChange, playing, reduceMotion])
  const jump = (n: number) => {
    setPlaying(false)
    onChange(start + Math.max(0, Math.min(steps, n)) * interval)
  }
  return (
    <div className="wc-daylight">
      <div
        className="wc-panorama"
        data-cities={items.length}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return
          setPlaying(false)
          drag.current = { x: e.clientX, value: index }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
          jump(
            Math.round(d.value + (steps * (e.clientX - d.x)) / e.currentTarget.getBoundingClientRect().width),
          )
        }}
      >
        {items.map((city) => (
          <City city={city} key={city.id} instant={at} locale={locale} />
        ))}
      </div>
      <div className="wc-day-controls">
        <label>
          <span>
            {zh ? '本地' : 'Local'} {homeTime.format(at)}
          </span>
          <input
            type="range"
            aria-label={zh ? '预览各地时间' : 'Preview city times'}
            min={0}
            max={steps}
            step={1}
            value={index}
            aria-valuetext={homeTime.format(at)}
            onChange={(e) => jump(Number(e.target.value))}
          />
        </label>
        <button
          type="button"
          onClick={() => {
            setPlaying(false)
            onChange(null)
          }}
        >
          {zh ? '回到现在' : 'Now'}
        </button>
        <button
          type="button"
          className="wc-day-play"
          onClick={() => {
            if (reduceMotion) {
              jump((index + 12) % steps)
              return
            }
            begin.current = index
            setPlaying(!playing)
          }}
        >
          {reduceMotion
            ? zh
              ? '后一小时'
              : '+1 hour'
            : playing
              ? zh
                ? '暂停'
                : 'Pause'
              : zh
                ? '看完一天'
                : 'Play a day'}
        </button>
      </div>
    </div>
  )
}
