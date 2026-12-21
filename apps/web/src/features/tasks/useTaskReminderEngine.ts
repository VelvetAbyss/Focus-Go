import { isTaskClosed } from './domain/taskRules'
import { useEffect, useRef } from 'react'
import { SYNC_DATA_UPDATED_EVENT, type SyncDataUpdatedDetail } from '../../data/sync/constants'
import { tasksRepo } from '../../data/repositories/tasksRepo'
import { usePreferences } from '../../shared/prefs/usePreferences'
import { useVisibleInterval } from '../../shared/hooks/usePageActivity'
import { emitTasksChanged, subscribeTasksChanged } from './taskSync'
import { reminderQueueStore } from './reminderQueueStore'
import { takePushFiredReminders } from '../../shared/push/webPush'
import type { TaskItem } from './tasks.types'

const POLL_INTERVAL_MS = 30_000
// setTimeout overflows past ~24.8 days; far-off reminders re-arm from a shorter wait.
const MAX_TIMEOUT_MS = 6 * 60 * 60 * 1000

const reminderDueAt = (task: TaskItem, leadMs: number) => {
  if (isTaskClosed(task) || typeof task.reminderAt !== 'number' || !Number.isFinite(task.reminderAt)
    || Number.isFinite(task.reminderFiredAt)) return null
  return task.reminderAt === task.reminderSnoozedUntil ? task.reminderAt : task.reminderAt - leadMs
}

/** When the next unfired reminder is due (lead time applied), or null if none. */
export const getNextReminderDueAt = (tasks: TaskItem[], leadMs: number): number | null => {
  let next: number | null = null
  for (const task of tasks) {
    const dueAt = reminderDueAt(task, leadMs)
    if (dueAt === null) continue
    if (next === null || dueAt < next) next = dueAt
  }
  return next
}

const fireDesktopNotification = (task: TaskItem) => {
  if (typeof window === 'undefined') return
  if (typeof Notification === 'undefined') return
  if (Notification.permission !== 'granted') return
  // The in-app reminder covers a focused window; anything else (hidden tab, window behind
  // another app) needs the system notification or the reminder goes unseen.
  if (document.visibilityState === 'visible' && document.hasFocus()) return
  try {
    const notification = new Notification(task.title?.trim() || 'Task reminder', {
      body: task.progressNote?.trim() || task.description?.trim() || 'Task reminder',
      tag: `task-reminder-${task.id}`,
      requireInteraction: true,
    })
    notification.onclick = () => {
      try {
        window.focus()
      } catch {
        // ignore
      }
      notification.close()
    }
  } catch (error) {
    console.warn('[useTaskReminderEngine] notification failed', error)
  }
}

/**
 * Reminders this device already showed as a push notification while the app was closed: mark
 * them fired (and sync that) instead of popping them up again now.
 */
export const markPushedRemindersFired = async (tasks: TaskItem[]) => {
  const pushed = await takePushFiredReminders()
  if (pushed.length === 0) return tasks
  const updated = new Map<string, TaskItem>()
  for (const record of pushed) {
    const task = tasks.find((item) => item.id === record.taskId)
    if (!task || task.reminderAt !== record.reminderAt || typeof task.reminderFiredAt === 'number') continue
    const saved = await tasksRepo.applyReminder(task, { type: 'fire', at: record.firedAt })
    if (saved) updated.set(task.id, saved)
  }
  return updated.size === 0 ? tasks : tasks.map((task) => updated.get(task.id) ?? task)
}

export const useTaskReminderEngine = () => {
  // Blurring the window must not discard a successful in-flight claim.
  const refreshRef = useRef<(() => Promise<void>) | null>(null)
  useVisibleInterval(() => { void refreshRef.current?.() }, POLL_INTERVAL_MS, { runOnVisible: true })
  const { taskReminderEnabled, taskReminderLeadMinutes } = usePreferences()

  useEffect(() => {
    const leadMs = Math.max(1, taskReminderLeadMinutes) * 60 * 1000
    let nextTimeoutId: number | undefined
    let disposed = false
    let running = false
    let requested = false

    // The timer, foreground polling and sync events share one read. Always
    // re-read storage at the deadline, even if no change event was delivered.
    const refresh = async () => {
      if (disposed) return
      if (running) {
        requested = true
        return
      }
      running = true
      window.clearTimeout(nextTimeoutId)
      try {
        do {
          requested = false
          const loaded = await tasksRepo.listReminders()
          if (disposed) return
          const tasks = await markPushedRemindersFired(loaded)
          if (disposed) return
          if (requested) continue
          const active = tasks.filter(task => !isTaskClosed(task) && Number.isFinite(task.reminderAt))
          reminderQueueStore.reconcile(active)
          if (!taskReminderEnabled) break

          const now = Date.now()
          const due = active.filter(task => (reminderDueAt(task, leadMs) ?? Infinity) <= now)
          if (!due.length) {
            const next = getNextReminderDueAt(active, leadMs)
            if (next !== null) nextTimeoutId = window.setTimeout(refresh, Math.min(MAX_TIMEOUT_MS, next - now + 50))
            break
          }
          // A different tab can win between the read and the write. Only the
          // successful writer shows a notification, using the current title.
          let fired = false
          for (const task of due.sort((a, b) => a.reminderAt! - b.reminderAt!)) {
            const saved = await tasksRepo.applyReminder(task, { type: 'fire', at: now })
            if (disposed) return
            if (!saved) continue
            fired = true
            reminderQueueStore.enqueue(saved)
            fireDesktopNotification(saved)
          }
          if (fired) emitTasksChanged('task-reminder-fired')
          else if (!requested) {
            // A pending remote apply may still own the row. Don't spin on it.
            nextTimeoutId = window.setTimeout(refresh, POLL_INTERVAL_MS)
          }
        } while (requested && !disposed)
      } catch (error) {
        if (!disposed) {
          console.warn('[useTaskReminderEngine] refresh failed', error)
          nextTimeoutId = window.setTimeout(refresh, POLL_INTERVAL_MS)
        }
      } finally {
        running = false
      }
    }
    const onSync = (event: Event) => {
      const topic = (event as CustomEvent<SyncDataUpdatedDetail>).detail?.topic
      if (!topic || topic === 'all' || topic === 'tasks') void refresh()
    }
    const unsubscribe = subscribeTasksChanged(refresh)
    window.addEventListener(SYNC_DATA_UPDATED_EVENT, onSync)
    refreshRef.current = refresh
    void refresh()
    return () => {
      disposed = true
      refreshRef.current = null
      window.clearTimeout(nextTimeoutId)
      window.removeEventListener(SYNC_DATA_UPDATED_EVENT, onSync)
      unsubscribe()
    }
  }, [taskReminderEnabled, taskReminderLeadMinutes])
}
