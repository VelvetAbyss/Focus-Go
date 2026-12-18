import { useWidgetSummary } from '../../dashboard/widgetPresentation'
import { useEffect, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import Card from '../../../shared/ui/Card'
import { useI18n } from '../../../shared/i18n/useI18n'
import { EXCHANGE_RATES } from '../../../lib/currency'
import { loadFxRates, readFxSnapshot, type FxSnapshot } from '../../../shared/fx/fxRates'
import './fx-card.css'

const FOREIGN = ['USD', 'CAD', 'EUR'] as const
type Foreign = (typeof FOREIGN)[number]

const money = (value: number) => Number.isFinite(value) && value > 0 ? value.toFixed(2) : ''
const sanitize = (value: string) => value.replace(/[^0-9.]/g, '').replace(/(\..*)\./, '$1')

/**
 * 汇率: today's rate for the currencies you quote in, and a two-way converter, so
 * "$12.50 FOB" is in yuan without another tab. Off by default (Manage widgets).
 */
const FxCard = () => {
  const { t, language } = useI18n()
  const [snapshot, setSnapshot] = useState<FxSnapshot | null>(() => readFxSnapshot())
  const [loading, setLoading] = useState(false)
  const edited = useRef(false)
  const [history, setHistory] = useState<string[]>([])
  const [failed, setFailed] = useState(false)
  const [foreign, setForeign] = useState<Foreign>('USD')
  const [foreignAmount, setForeignAmount] = useState('1')
  const [cnyAmount, setCnyAmount] = useState('')

  const refresh = (force: boolean) => {
    setLoading(true)
    void loadFxRates(force).then((next) => {
      setLoading(false)
      setFailed(!next)
      if (next) setSnapshot(next)
    })
  }

  useEffect(() => {
    refresh(false)
  }, [])

  // CNY for one unit: live when known, the app's fixed estimate otherwise (only USD has one).
  const cnyPer = (currency: Foreign) =>
    snapshot?.rates[currency] ? snapshot.rates.CNY / snapshot.rates[currency] : currency === 'USD' ? EXCHANGE_RATES.USD : null
  const rate = cnyPer(foreign)

  // The yuan side follows the foreign side unless you typed in it.
  const [lastEdited, setLastEdited] = useState<'foreign' | 'cny'>('foreign')
  const shownCny = lastEdited === 'foreign' ? (rate ? money(Number(foreignAmount) * rate) : '') : cnyAmount
  const shownForeign = lastEdited === 'cny' ? (rate ? money(Number(cnyAmount) / rate) : '') : foreignAmount
  const remember = () => {
    if (!edited.current || !rate || !shownCny || !shownForeign) return
    edited.current = false
    const line = `${money(Number(shownForeign))} ${foreign} = ${money(Number(shownCny))} CNY`
    setHistory(previous => [line, ...previous.filter(item => item !== line)].slice(0, 3))
  }

  const updated = snapshot
    ? new Intl.DateTimeFormat(language === 'zh' ? 'zh-CN' : 'en-US', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(snapshot.updatedAt)
    : null

  useWidgetSummary({ value: rate ? `1 ${foreign} = ${rate.toFixed(4)} CNY` : t('fx.unavailable'), detail: snapshot ? t('fx.updated', { time: updated! }) : failed ? t('fx.estimate') : t('fx.loading') })

  return (
    <Card
      className="dashboard-widget-card fx-card"
      eyebrow={t('fx.eyebrow')}
    >
      <div className="fx-card__body">
        <p className="fx-card__rate">
          {rate ? (
            <>
              <span className="fx-card__unit">1 {foreign}</span>
              <span className="fx-card__eq">=</span>
              <span className="fx-card__value">{rate.toFixed(4)}</span>
              <span className="fx-card__unit">CNY</span>
            </>
          ) : (
            <span className="fx-card__unit">{t('fx.unavailable')}</span>
          )}
        </p>

        <div className="fx-card__convert">
          <label className="fx-card__field">
            <select value={foreign} onChange={(event) => setForeign(event.target.value as Foreign)} aria-label={t('fx.currency')}>
              {FOREIGN.map((code) => (
                <option key={code} value={code}>{code}</option>
              ))}
            </select>
            <input
              value={shownForeign}
              onBlur={remember}
              onChange={(event) => {
                edited.current = true
                setLastEdited('foreign')
                setForeignAmount(sanitize(event.target.value))
              }}
              inputMode="decimal"
              aria-label={t('fx.amountIn', { code: foreign })}
            />
          </label>
          <span className="fx-card__arrow" aria-hidden>⇄</span>
          <label className="fx-card__field">
            <span className="fx-card__code">CNY</span>
            <input
              value={shownCny}
              onBlur={remember}
              onChange={(event) => {
                edited.current = true
                setLastEdited('cny')
                setCnyAmount(sanitize(event.target.value))
              }}
              inputMode="decimal"
              aria-label={t('fx.amountIn', { code: 'CNY' })}
            />
          </label>
        </div>

        <div className="fx-card__meta">
          <span>
          {snapshot ? t('fx.updated', { time: updated! }) : failed ? t('fx.estimate') : t('fx.loading')}
          {snapshot && failed ? ` · ${t('fx.stale')}` : ''}
          </span>
        <button
          type="button"
          className={`fx-card__refresh${loading ? ' is-loading' : ''}`}
          onClick={() => refresh(true)}
          aria-label={t('fx.refresh')}
          title={t('fx.refresh')}
          disabled={loading}
          aria-busy={loading}
        >
          <RotateCcw size={16} strokeWidth={1.8} aria-hidden />
        </button>
        </div>
        <div className="fx-card__history">
          <p>{language === 'zh' ? '最近换算' : 'Recent conversions'}</p>
          {history.length > 0 ? history.map(row => <span key={row}>{row}</span>) :
            <span>{language === 'zh' ? '汇率保留四位小数，换算金额保留两位。' : 'Rates use four decimals. Converted amounts use two.'}</span>}
        </div>
      </div>
    </Card>
  )
}

export default FxCard
