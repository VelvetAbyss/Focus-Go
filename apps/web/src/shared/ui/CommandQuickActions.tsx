import { useState } from 'react'
import { BreakClock } from '../../features/salary/BreakClock'
import { useVisibleInterval } from '../hooks/usePageActivity'
import { Coffee, Pause, Play } from 'lucide-react'
import { Command } from 'cmdk'
import { useI18n } from '../i18n/useI18n'
import type { useSharedFocusTimer } from '../../features/focus/useSharedFocusTimer'
import { startBreak, stopBreak, useSalaryState } from '../../features/salary/useSalaryState'

type Timer = ReturnType<typeof useSharedFocusTimer>
export type QuickActionHandler = (id: string, action: QuickAction['act']) => void
type CommandQuickActionsProps = {
  needle: string
  timer: Pick<Timer, 'loadState' | 'startForTask' | 'pause' | 'resume'> & {
    state: Pick<Timer['state'], 'running' | 'starting' | 'status' | 'durationMinutes'>
  }
  pending: string
  run: QuickActionHandler
}

type QuickAction = {
  id: string
  label: string
  keywords: string
  icon: typeof Play
  act: () => boolean | Promise<boolean | void>
}

function ElapsedBreak({ start }: { start: number }) {
  const [now, setNow] = useState(Date.now)
  useVisibleInterval(() => setNow(Date.now()), 1000, { runOnVisible: true })
  return <strong aria-hidden="true"><BreakClock elapsed={now - start} /></strong>
}

const CommandQuickActions = ({ needle, timer, pending, run }: CommandQuickActionsProps) => {
  const { t } = useI18n()
  const { state, startForTask, pause, resume } = timer
  const { settings, activeBreakStartAt } = useSalaryState()

  const actions: QuickAction[] = []
  if (timer.loadState === 'ready') {
    if (state.running) {
      actions.push({ id: 'focus-pause', label: t('commandPalette.do.pauseFocus'), keywords: 'pause focus timer 暂停 专注', icon: Pause, act: pause })
    } else if (state.status === 'paused') {
      actions.push({ id: 'focus-resume', label: t('commandPalette.do.resumeFocus'), keywords: 'resume focus timer 继续 专注', icon: Play, act: resume })
    } else if (!state.starting || pending === 'focus-start') {
      actions.push({
        id: 'focus-start',
        label: t('commandPalette.do.startFocus', { n: state.durationMinutes }),
        keywords: 'start focus pomodoro timer 开始 专注 番茄',
        icon: Play,
        act: () => startForTask(state.durationMinutes),
      })
    }
  }
  if (settings || activeBreakStartAt) {
    actions.push(
      activeBreakStartAt
        ? { id: 'break-stop', label: t('commandPalette.do.stopBreak'), keywords: 'end break 结束 摸鱼 休息', icon: Coffee, act: () => stopBreak() }
        : { id: 'break-start', label: t('commandPalette.do.startBreak'), keywords: 'start break 开始 摸鱼 休息', icon: Coffee, act: () => startBreak() },
    )
  }

  const visible = actions.filter((action) => !needle || `${action.label} ${action.keywords}`.toLowerCase().includes(needle))
  if (visible.length === 0) return null

  return (
    <Command.Group heading={t('commandPalette.group.do')} className="command-palette__group">
      {visible.map((action) => {
        const Icon = action.icon
        return (
          <Command.Item
            key={action.id}
            value={`do:${action.id}`}
            className="command-palette__item fg-action"
            aria-busy={pending === action.id}
            onSelect={() => run(action.id, action.act)}
          >
            <Icon className="size-4" />
            <span>{action.label}</span>
            {action.id === 'break-stop' && activeBreakStartAt && <ElapsedBreak start={activeBreakStartAt} />}
          </Command.Item>
        )
      })}
    </Command.Group>
  )
}

export default CommandQuickActions
