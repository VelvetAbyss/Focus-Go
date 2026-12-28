import type { TaskItem } from '../tasks.types'
import { withChase, type ChaseSchedule } from './taskFollowUp'
import type { Edit } from './taskSchedule'
export function followUpDraft(who: string, tasks: TaskItem[], english: boolean) {
  const lines = tasks
    .map((task, index) => {
      const text = task.title.trim()
      const prefix = who.toLowerCase() + ' '
      const title = text.toLowerCase().startsWith(prefix) ? text.slice(prefix.length) : text
      return index + 1 + '. ' + title
    })
    .join('\n')
  return english
    ? `Hi ${who},\n\nCould you please help confirm the following?\n\n${lines}\n\nThanks!`
    : `${who}，你好！\n\n麻烦帮忙确认以下事项。\n\n${lines}\n\n谢谢！`
}
export function followUpEdits(
  tasks: TaskItem[],
  who: string,
  text: string,
  now: number,
  workStart: number,
  schedule?: ChaseSchedule,
): Edit[] {
  return tasks
    .filter((task) => task.status === 'waiting' && task.waitingOn?.trim().toLowerCase() === who.toLowerCase())
    .map((task) => {
      const { chasedAt, dueDate, reminderAt, reminderFiredAt, reminderSnoozedUntil, progressHistory } = withChase(
        task,
        text,
        now,
        workStart,
        schedule,
      )
      return {
        task,
        patch: { chasedAt, dueDate, reminderAt, reminderFiredAt, reminderSnoozedUntil, progressHistory },
      }
    })
}
