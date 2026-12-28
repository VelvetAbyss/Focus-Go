import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useI18n } from '../../shared/i18n/useI18n'
import { useToast } from '../../shared/ui/toast/toast'
import { readCrmReturnPath, readNoteReturnPath } from '../../shared/navigation/returnPath'
import { takeOpenRequest } from '../../shared/navigation/openRequest'
import type { TaskItem } from './tasks.types'

// Search and push notifications already navigate. Only the committed URL
// selects the drawer, even if the user immediately goes Back or Forward.
export function useTaskDrawerRoute(
  ready: boolean,
  tasks: TaskItem[],
  active: TaskItem | null,
  select: (task: TaskItem | null) => void,
  reload: () => Promise<TaskItem[] | undefined>,
) {
  const [params, setParams] = useSearchParams()
  const beforeLeave = useRef<(() => Promise<boolean>) | null>(null)
  const activeId = active?.id
  const previous = useRef(params)
  const { t } = useI18n()
  const toast = useToast()
  const id = params.get('task')
  const next = id ? tasks.find(task => task.id === id) ?? null : null
  const [checked, setChecked] = useState<URLSearchParams | null>(null)
  const needsRefresh = !!id && !next && checked !== params

  // A second tab can add a search hit after this view loaded. Check storage
  // once for this committed URL before treating the link as stale.
  useEffect(() => {
    if (!ready || !id) return
    takeOpenRequest('task')
    if (!needsRefresh) return
    let cancelled = false
    const refresh = async () => {
      if (cancelled) return
      try {
        const rows = await reload()
        // A superseded read cannot confirm that this task is absent.
        if (!cancelled && rows) setChecked(params)
      } catch {
        if (!cancelled) toast.push({
          message: t('tasks.flow.loadFailed'), variant: 'error',
          actionLabel: t('tasks.flow.retry'), onAction: refresh,
        })
      }
    }
    void refresh()
    return () => { cancelled = true }
  }, [ready, id, needsRefresh, params, reload, tasks, t, toast])

  useEffect(() => {
    if (!ready || needsRefresh) return
    let cancelled = false
    const sync = async () => {
      if (activeId && activeId !== next?.id && beforeLeave.current) {
        const saved = await beforeLeave.current()
        if (cancelled) return
        if (!saved) {
          // Preserve the failed draft and its Retry action. Do not replace
          // the history entry the user was trying to return to.
          if (id !== activeId) setParams(previous.current)
          return
        }
      }
      previous.current = params
      select(next)
      if (id && !next) {
        const clean = new URLSearchParams(params)
        clean.delete('task')
        if (readCrmReturnPath(params.toString()) || readNoteReturnPath(params.toString())) clean.delete('from')
        setParams(clean, { replace: true })
      }
    }
    void sync()
    return () => { cancelled = true }
  }, [ready, needsRefresh, activeId, id, next, params, setParams, select])

  return beforeLeave
}
