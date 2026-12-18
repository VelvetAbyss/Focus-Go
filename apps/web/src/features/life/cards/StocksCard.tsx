import { useContext } from 'react'
import { useI18n } from '../../../shared/i18n/useI18n'
import { useWidgetSummary, WidgetExpandedContext } from '../../dashboard/widgetPresentation'
import { useEffect, useMemo, useRef, useState } from 'react'
import Card from '../../../shared/ui/Card'
import Dialog from '../../../shared/ui/Dialog'
import Button from '../../../shared/ui/Button'
import { AppNumber } from '../../../shared/ui/AppNumber'
import type { StockItem } from '../../../data/models/types'
import { stocksRepo } from '../../../data/repositories/stocksRepo'
import { hasTwelveDataKey, searchRemoteStocks, type RemoteStockCandidate } from '../stocksApi'
const signed = (value?: number, unit = '') => value == null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(2)}${unit}`
const quoteClass = (value?: number) => !value ? '' : value > 0 ? 'is-up' : 'is-down'
const price = (stock: StockItem) => {
  if (stock.lastPrice == null) return '—'
  const symbol = stock.currency === 'USD' ? '$' : stock.currency === 'CNY' ? '¥' : `${stock.currency} `
  return symbol + stock.lastPrice.toFixed(2)
}


const StocksCard = () => {
  const expanded = useContext(WidgetExpandedContext)
  const zh = useI18n().language === 'zh'
  const [open, setOpen] = useState(false)
  const [stocks, setStocks] = useState<StockItem[]>([])
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<RemoteStockCandidate[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const searchAreaRef = useRef<HTMLDivElement | null>(null)

  const selected = useMemo(() => stocks.find((item) => item.id === selectedId) ?? null, [stocks, selectedId])
  const gainers = stocks.filter((item) => (item.changePercent ?? 0) > 0).length
  const points = selected?.chartPoints ?? []
  const low = Math.min(...points)
  const high = Math.max(...points)
  const isSession = points.length === 4 && points[1] === low && points[2] === high
  const names = isSession
    ? (zh ? ['开盘', '最低', '最高', '收盘'] : ['Open', 'Low', 'High', 'Close'])
    : (zh ? ['起点', '第 2 点', '第 3 点', '终点'] : ['Start', '2', '3', 'End'])

  const loadStocks = async () => {
    const rows = await stocksRepo.list()
    setStocks(rows)
    setSelectedId((current) => current ?? rows[0]?.id ?? null)
  }

  useWidgetSummary({
    value: String(stocks.length),
    detail: selected ? `${selected.symbol} · ${price(selected)} · ${signed(selected.changePercent, '%')}` : '',
    items: stocks.filter(item => item !== selected).slice(0, 3).map(item => `${item.symbol} · ${price(item)}`),
  })

  useEffect(() => {
    void loadStocks()
  }, [])

  useEffect(() => {
    if (!open) {
      setResults([])
      return
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (!searchAreaRef.current?.contains(event.target as Node)) setResults([])
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [open])

  const handleSearch = async () => {
    if (!hasTwelveDataKey()) {
      setHint(zh ? '请先在设置的连接页面填写 Twelve Data API 密钥。' : 'Add your Twelve Data API key in Settings → Integrations to enable live stock search.')
      return
    }
    const nextQuery = query.trim()
    if (!nextQuery) return
    setSearching(true)
    setHint(null)
    try {
      setResults(await searchRemoteStocks(nextQuery))
    } catch {
      setHint(zh ? '暂时无法查询，请更换代码重试。' : 'Stock search failed. Try another symbol.')
    } finally {
      setSearching(false)
    }
  }

  const handleAdd = async (candidate: RemoteStockCandidate) => {
    const existing = stocks.find((item) => item.symbol === candidate.symbol)
    if (existing) {
      const updated = await stocksRepo.update(existing.id, { ...candidate, lastSyncedAt: Date.now() })
      if (updated) {
        setStocks((current) => [updated, ...current.filter((item) => item.id !== updated.id)])
        setSelectedId(updated.id)
      }
      return
    }
    const created = await stocksRepo.create({ ...candidate, pinned: true })
    setStocks((current) => [created, ...current.filter((item) => item.id !== created.id)])
    setSelectedId(created.id)
  }

  const handlePatch = async (patch: Partial<StockItem>) => {
    if (!selected) return
    const updated = await stocksRepo.update(selected.id, patch)
    if (!updated) return
    setStocks((current) => [updated, ...current.filter((item) => item.id !== updated.id)])
    setSelectedId(updated.id)
  }

  const handleRemove = async (id: string) => {
    await stocksRepo.remove(id)
    const next = stocks.filter((item) => item.id !== id)
    setStocks(next)
    setSelectedId(next[0]?.id ?? null)
  }

  return (
    <>
      <Card eyebrow={zh ? '市场' : 'Markets'} title={zh ? '自选股' : 'Stocks'} className="life-card life-card--stocks" onClick={() => setOpen(true)} style={{ cursor: 'pointer' }}>
        <div className="life-card__body">
          {stocks.length > 0 ? (
            <div className="life-stocks__ticker-list">
              {(expanded ? stocks : stocks.slice(0, 4)).map((item) => (
                <div key={item.id} className="life-stocks__ticker-row">
                  <span className="life-stocks__ticker-sym" title={item.symbol}>{item.symbol}</span>
                  <span className="life-stocks__ticker-price">{price(item)}</span>
                  <span className={`life-stocks__ticker-price ${quoteClass(item.changePercent)}`}>{signed(item.changePercent, '%')}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="life-stocks__empty">
              <div className="life-stocks__empty-icon">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>
              </div>
              <p className="life-stocks__empty-text">{zh ? '添加关注的股票' : 'Track symbols you care about'}</p>
            </div>
          )}

          <div className="life-card__stats">
            <button type="button" className="life-inline-link" onClick={(event) => { event.stopPropagation(); setOpen(true) }}>
              {zh ? (stocks.length ? `查看全部 ${stocks.length} 只` : '添加自选股') : (stocks.length ? `View all ${stocks.length} stocks` : 'Add a stock')}
            </button>
            <div className="life-stat life-stat--muted">
              <span className="life-stat__value"><AppNumber value={gainers} animated /></span>
              <span className="life-stat__label">{zh ? '上涨' : 'positive'}</span>
            </div>
          </div>
        </div>
      </Card>

      <Dialog open={open} onClose={() => setOpen(false)} panelClassName="life-modal__panel" contentClassName="life-modal__content">
        <div className="life-modal__header">
          <div>
            <p className="life-modal__eyebrow">{zh ? '市场' : 'Markets'}</p>
            <h2 className="life-modal__title">{zh ? '自选股' : 'Stocks'}</h2>
          </div>
          <button type="button" className="life-modal__close" onClick={() => setOpen(false)} aria-label={zh ? '关闭' : 'Close'}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M2 2l12 12M14 2L2 14" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/></svg>
          </button>
        </div>

        <div ref={searchAreaRef}>
          <div className="life-modal__search-bar">
            <input
              className="life-search__input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') void handleSearch() }}
              placeholder={zh ? '搜索股票代码或公司…' : 'Search symbol or company…'}
            />
            <Button type="button" onClick={() => void handleSearch()} disabled={searching}>
              {searching ? (zh ? '查询中…' : 'Searching…') : (zh ? '搜索' : 'Search')}
            </Button>
          </div>

          {hint ? <p className="life-search__hint" style={{ padding: '0 24px' }}>{hint}</p> : null}

          {results.length > 0 ? (
            <div className="life-modal__results">
              {results.map((item) => (
                <button key={item.symbol} type="button" className="life-results__item" onClick={() => void handleAdd(item)}>
                  <div>
                    <strong>{item.symbol}</strong>
                    <p>{item.name}</p>
                  </div>
                  <span className="life-results__add">+</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="life-modal__body">
          <aside className="life-modal__sidebar">
            {stocks.length === 0 ? <p className="life-search__hint">{zh ? '搜索并添加第一只自选股。' : 'No symbols yet. Search to add one.'}</p> : null}
            {stocks.map((item) => (
              <button key={item.id} type="button" className={`life-modal__list-item${selectedId === item.id ? ' is-active' : ''}`} onClick={() => setSelectedId(item.id)}>
                <div className="life-modal__stock-badge">
                  <span aria-hidden="true" className="life-modal__stock-symbol">{item.symbol.slice(0, 1)}</span>
                </div>
                <div className="life-modal__list-meta">
                  <strong>{item.symbol}</strong>
                  <p>{item.name}</p>
                </div>
                <span className={`life-modal__stock-price ${quoteClass(item.changePercent)}`}>
                  {price(item)}
                </span>
              </button>
            ))}
          </aside>

          <div className="life-modal__detail">
            {selected ? (
              <>
                <div className="life-modal__detail-hero">
                  <div className="life-modal__stocks-hero-text">
                    <h3 className="life-modal__detail-title">{selected.symbol}</h3>
                    <p className="life-modal__detail-author">{selected.name}</p>
                    <p className="life-modal__detail-meta">{selected.exchange ?? (zh ? '交易所未收录' : 'Unknown exchange')} · {selected.currency}</p>
                  </div>
                  {typeof selected.lastPrice === 'number' ? (
                    <div className="life-modal__stocks-price">
                      <strong>{price(selected)}</strong>
                      <span className={quoteClass(selected.changePercent)}>
                        {signed(selected.change)} · {signed(selected.changePercent, '%')}
                      </span>
                    </div>
                  ) : null}
                </div>

                {points.length === 4 && (
                  <figure className="life-quote">
                    <figcaption>{isSession ? (zh ? '单日行情' : 'Session prices') : (zh ? '历史采样' : 'Price samples')} · {selected.currency}
                      {selected.lastSyncedAt ? <span>{zh ? '更新于 ' : 'Updated '}{new Date(selected.lastSyncedAt).toLocaleString(zh ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span> : <span>{zh ? '未记录时间' : 'Time unavailable'}</span>}
                    </figcaption>
                    <div className="life-stock-chart">
                      {points.map((point, index) => (
                        <div key={names[index]}>
                          <strong>{point.toFixed(2)}</strong>
                          <span aria-hidden="true" className="life-stock-chart__bar" style={{ height: high === low ? 48 : 16 + 64 * (point - low) / (high - low) }} />
                          {names[index]}
                        </div>
                      ))}
                    </div>
                  </figure>
                )}

                <label className="life-field">
                  <span>{zh ? '备注' : 'Note'}</span>
                  <textarea
                    className="life-field__textarea"
                    value={selected.note ?? ''}
                    onChange={(event) => void handlePatch({ note: event.target.value })}
                    placeholder={zh ? '写下关注这只股票的原因' : 'Why are you tracking this symbol?'}
                  />
                </label>

                <label className="life-field life-field--inline">
                  <span>{zh ? '置顶' : 'Pinned'}</span>
                  <input type="checkbox" checked={selected.pinned} onChange={(event) => void handlePatch({ pinned: event.target.checked })} />
                </label>

                <div className="life-modal__detail-actions">
                  <Button type="button" className="button button--ghost" onClick={() => void handleRemove(selected.id)}>
                    {zh ? '移出自选股' : 'Remove'}
                  </Button>
                </div>
              </>
            ) : (
              <div className="life-modal__empty">
                <p>{zh ? '选择一只股票查看行情与备注。' : 'Select a symbol to view quote details and notes.'}</p>
              </div>
            )}
          </div>
        </div>
      </Dialog>
    </>
  )
}

export default StocksCard
