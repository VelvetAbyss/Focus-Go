import { WidgetExpandedContext } from '../../dashboard/widgetPresentation'
import { useContext } from 'react'
import { CheckSquare, ChevronDown, ChevronRight, ChevronUp, Flame, List, PenLine, Timer, Type, X } from 'lucide-react'
import { useState } from 'react'
import Dialog from '../../../shared/ui/Dialog'
import { AppNumber } from '../../../shared/ui/AppNumber'
import type { DailyReviewPresentationModel } from '../cards/lifeDesignAdapters'
import { iconButtonStyle, inter, modalHeaderStyle, modalLayoutStyle, mutedText, playfair, sectionBorder } from './lifeDesignPrimitives'
import { useLifeI18n } from '../lifeI18n'

type RangeKey = 'week' | 'month'

type Props = {
  model: DailyReviewPresentationModel
  open: boolean
  activeRange: RangeKey
  onOpen: () => void
  onClose: () => void
  onRangeChange: (value: RangeKey) => void
}

const iconMap = {
  tasks: CheckSquare,
  subtasks: List,
  focus: Timer,
  diary: PenLine,
  notes: Type,
  stay: Flame,
} as const

export const DailyReviewCardSurface = ({ model, open, activeRange, onOpen, onClose, onRangeChange }: Props) => {
  const { t, language } = useLifeI18n()
  const expanded = useContext(WidgetExpandedContext)
  const zh = language === 'zh'
  const peak = Math.max(1, ...model.trend)
  const detail = model.detailRanges[activeRange]
  const [expandedTaskIds, setExpandedTaskIds] = useState<Record<string, boolean>>({})

  return (
    <>
      <div
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          width: '100%',
          height: '100%',
          overflow: 'hidden',
          borderRadius: 24,
          cursor: 'pointer',
          background: 'var(--bg-elevated)',
          border: '1px solid transparent',
          boxShadow: 'var(--shadow-card)',
        }}
        className="life-tile" onClick={onOpen}
      >
        <div className="life-tile__header" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', padding: '16px 20px 12px', borderBottom: '1px solid color-mix(in srgb, var(--text-primary) 7%, transparent)' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
              <CheckSquare size={13} color="color-mix(in srgb, var(--text-primary) 38%, transparent)" />
              <span style={{ ...inter(10, 600, 'var(--text-tertiary)'), letterSpacing: 'var(--tracking-caps)', textTransform: 'uppercase' }}>{model.header.eyebrow}</span>
            </div>
            <h3 style={{ ...playfair(18, 500), lineHeight: 'var(--type-ui-leading)' }}>{model.header.title}</h3>
          </div>
          <div style={{ width: 28, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 999, color: 'color-mix(in srgb, var(--text-primary) 38%, transparent)', marginTop: 2 }}>
            <ChevronRight size={15} />
          </div>
        </div>

        <div className="life-tile__content" style={{ padding: '14px 20px 14px' }}>
          <div className="life-tile__metrics" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', columnGap: 12, rowGap: 14, marginBottom: 14 }}>
            {model.todayMetrics.map((item) => {
              const Icon = iconMap[item.key as keyof typeof iconMap]
              return (
                <div key={item.key} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Icon size={11} color="color-mix(in srgb, var(--text-primary) 32%, transparent)" strokeWidth={2} />
                  </div>
                  <span style={{ ...inter(9, 600, 'var(--text-tertiary)'), letterSpacing: 'var(--tracking-caps)', textTransform: 'uppercase' }}>{item.label}</span>
                  <div style={{ ...inter(20, 600, item.value === '—' ? 'color-mix(in srgb, var(--text-primary) 22%, transparent)' : 'var(--text-primary)'), letterSpacing: '-0.02em', lineHeight: 1 }} className="tabular-nums">
                    {typeof item.value === 'number' ? <AppNumber value={item.value} animated /> : item.value}
                  </div>
                </div>
              )
            })}
          </div>
          <button type="button" className="life-inline-link" onClick={event => { event.stopPropagation(); onRangeChange('week'); onOpen() }}>
            {zh ? '查看近 7 天复盘' : 'Review the last 7 days'} ›
          </button>
          {expanded && <figure className="life-week-bars">
            <figcaption>{zh ? '每天完成的任务（项）' : 'Tasks completed each day'}</figcaption>
            {model.trend.map((count, index) => {
              const day = new Date()
              day.setDate(day.getDate() + index - 6)
              return <span key={index}>
                {count}
                <i style={{ height: 2 + count / peak * 56 }} />
                {day.toLocaleDateString(zh ? 'zh-CN' : 'en-US', { weekday: 'short' })}
              </span>
            })}
          </figure>}
        </div>
      </div>

      {open ? <Dialog open={open} onClose={onClose} panelClassName="life-modal__panel" contentClassName="life-modal__content">
        <div style={modalLayoutStyle}>
          <div style={modalHeaderStyle}>
            <h2 style={playfair(22, 500)}>{model.header.title}</h2>
            <div style={{ display: 'inline-flex', padding: 4, borderRadius: 14, background: 'color-mix(in srgb, var(--text-primary) 6%, transparent)', border: '1px solid color-mix(in srgb, var(--text-primary) 8%, transparent)' }}>
              {(['week', 'month'] as const).map((range) => (
                <button
                  key={range}
                  aria-pressed={activeRange === range}
                  type="button"
                  onClick={() => onRangeChange(range)}
                  style={{
                    ...inter(12, activeRange === range ? 600 : 500, activeRange === range ? 'var(--bg-elevated)' : 'var(--text-tertiary)'),
                    border: 'none',
                    borderRadius: 10,
                    background: activeRange === range ? 'var(--text-primary)' : 'transparent',
                    padding: '8px 16px',
                    cursor: 'pointer',
                  }}
                >
                  {range === 'week' ? t('life.daily.week') : t('life.daily.month')}
                </button>
              ))}
            </div>
            <button type="button" onClick={onClose} aria-label={zh ? '关闭' : 'Close'} style={iconButtonStyle}>
              <X size={16} />
            </button>
          </div>

          <div className="life-detail-split" style={{ display: 'grid', gridTemplateColumns: '360px 1fr', minHeight: 0, flex: 1, marginTop: 0, borderTop: `1px solid ${sectionBorder}` }}>
            <div style={{ borderRight: `1px solid ${sectionBorder}`, padding: 24, overflowY: 'auto' }}>
              <p style={{ ...inter(10, 500, 'var(--text-tertiary)'), letterSpacing: 'var(--tracking-caps)', textTransform: 'uppercase', marginBottom: 16 }}>
                {activeRange === 'week' ? t('life.daily.summary7days') : t('life.daily.summary30days')}
              </p>
              <div style={{ display: 'grid' }}>
                {detail.summary.map((item) => {
                  const Icon = iconMap[item.key as keyof typeof iconMap]
                  return (
                    <div key={item.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '14px 0', borderBottom: item.key === detail.summary[detail.summary.length - 1]?.key ? 'none' : '1px solid color-mix(in srgb, var(--text-primary) 9%, transparent)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <div style={{ width: 28, height: 28, borderRadius: 10, background: 'color-mix(in srgb, var(--text-primary) 6%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <Icon size={14} color="color-mix(in srgb, var(--text-primary) 55%, transparent)" />
                        </div>
                        <div>
                          <p style={{ ...inter(12, 500) }}>{item.label}</p>
                          {item.sub ? <p style={{ ...inter(10, 400, mutedText), marginTop: 2 }}>{item.sub}</p> : null}
                        </div>
                      </div>
                      <div style={{ ...playfair(20, 600), letterSpacing: '-0.03em' }}>
                        {typeof item.value === 'number' ? <AppNumber value={item.value} animated /> : item.value}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div style={{ display: 'flex', minHeight: 0, flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '24px 28px 20px', borderBottom: `1px solid ${sectionBorder}` }}>
                <div>
                  <p style={{ ...inter(10, 600, 'var(--text-tertiary)'), letterSpacing: 'var(--tracking-caps)', textTransform: 'uppercase', marginBottom: 4 }}>{t('life.daily.completed')}</p>
                  <h3 style={playfair(20, 500)}>{t('life.daily.completedTasks')}</h3>
                </div>
                <span style={{ ...inter(11, 500, mutedText), background: 'color-mix(in srgb, var(--text-primary) 7%, transparent)', borderRadius: 999, padding: '4px 10px' }}>{detail.tasks.length}</span>
              </div>

              <div
                data-testid="daily-review-tasks-scroll"
                style={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', WebkitOverflowScrolling: 'touch', padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }}
              >
                {detail.tasks.length === 0 ? (
                  <div style={{ display: 'flex', minHeight: 220, flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
                    <div style={{ width: 48, height: 48, marginBottom: 16, borderRadius: 999, background: 'color-mix(in srgb, var(--text-primary) 5%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <CheckSquare size={18} color="color-mix(in srgb, var(--text-primary) 22%, transparent)" />
                    </div>
                    <p style={{ ...playfair(15, 500, 'var(--text-tertiary)'), marginBottom: 6 }}>{t('life.daily.noCompletedTasks')}</p>
                    <p style={inter(12, 400, 'var(--text-tertiary)')}>{t('life.daily.noCompletedTasksInRange')}</p>
                  </div>
                ) : (
                  detail.tasks.map((task) => (
                    <article key={task.id} style={{ minHeight: 74, borderRadius: 18, background: 'var(--bg-elevated)', border: '1px solid color-mix(in srgb, var(--text-primary) 8%, transparent)', overflow: 'hidden', flexShrink: 0 }}>
                      <button
                        type="button"
                        onClick={() => setExpandedTaskIds((current) => ({ ...current, [task.id]: !(current[task.id] ?? true) }))}
                        style={{ display: 'flex', width: '100%', justifyContent: 'space-between', gap: 12, padding: '16px 18px', border: 'none', background: 'transparent', cursor: task.subtasks.length > 0 ? 'pointer' : 'default', textAlign: 'left' }}
                      >
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                            <div style={{ width: 16, height: 16, borderRadius: 4, background: '#6EAB7A', border: '1px solid rgba(110,171,122,0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <CheckSquare size={9} color="white" strokeWidth={2.5} />
                            </div>
                            <p style={{ ...playfair(14, 500) }}>{task.title}</p>
                          </div>
                          <p style={inter(11, 400, mutedText)}>{task.completedLabel}{task.subtasks.length ? ` · ${t('life.daily.subtasksCount', { count: task.subtasks.length })}` : ''}</p>
                        </div>
                        {task.subtasks.length > 0 ? ((expandedTaskIds[task.id] ?? true) ? <ChevronUp size={14} color="color-mix(in srgb, var(--text-primary) 30%, transparent)" /> : <ChevronDown size={14} color="color-mix(in srgb, var(--text-primary) 30%, transparent)" />) : null}
                      </button>
                      {(expandedTaskIds[task.id] ?? true) ? <div style={{ padding: '14px 18px', display: 'grid', gap: 10, borderTop: `1px solid ${sectionBorder}` }}>
                        {task.subtasks.length === 0 ? <p style={inter(12, 400, mutedText)}>{t('life.daily.noSubtasks')}</p> : task.subtasks.map((subtask) => (
                          <div key={subtask.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <div style={{ width: 14, height: 14, borderRadius: 4, background: subtask.done ? 'rgba(110,171,122,0.15)' : 'color-mix(in srgb, var(--text-primary) 6%, transparent)', border: `1px solid ${subtask.done ? 'rgba(110,171,122,0.25)' : 'color-mix(in srgb, var(--text-primary) 8%, transparent)'}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              {subtask.done ? <CheckSquare size={7} color="#6EAB7A" strokeWidth={2.5} /> : null}
                            </div>
                            <span style={inter(13, 400, subtask.done ? 'var(--text-primary)' : mutedText)}>{subtask.title}</span>
                          </div>
                        ))}
                      </div> : null}
                    </article>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </Dialog> : null}
    </>
  )
}
