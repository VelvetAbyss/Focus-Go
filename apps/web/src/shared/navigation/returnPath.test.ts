import { describe, expect, it } from 'vitest'
import { buildNoteRouteWithReturn, buildTaskRouteFromNote, readNoteReturnPath, readReturnPath, withReturnPath, withTaskContext } from './returnPath'

describe('return paths', () => {
  it('round-trips a project notes filter and task detail', () => {
    expect(readReturnPath(new URL(buildNoteRouteWithReturn('n 1', '/projects/p1?tab=notes&q=plan'), 'https://focusgo.local').search))
      .toBe('/projects/p1?tab=notes&q=plan')
    expect(readReturnPath(new URL(withReturnPath('/focus', '/tasks?task=t1'), 'https://focusgo.local').search))
      .toBe('/tasks?task=t1')
  })

  it('rejects external and unrelated destinations', () => {
    for (const from of ['//evil.example', '/\\evil.example', '/admin', 'https://evil.example', '/tasks#fragment']) {
      expect(readReturnPath(`?from=${encodeURIComponent(from)}`)).toBeNull()
    }
  })

  it('falls back to the task detail when the source route cannot restore it', () => {
    expect(withTaskContext('/calendar', 't 1')).toBe('/tasks?task=t%201')
  })

  it('round-trips a task to its project note, falling back to the note for an oversized source', () => {
    const project = '/projects/p1?tab=notes&q=Winter+train'
    const noteFrom = (path: string | null) => readNoteReturnPath(new URL(buildTaskRouteFromNote('t1', 'n1', path), 'https://focusgo.local').search)
    expect(noteFrom(project)).toBe(buildNoteRouteWithReturn('n1', project))
    expect(noteFrom(project + encodeURIComponent('旅'.repeat(140)))).toBe('/note?note=n1')
    expect(noteFrom(null)).toBe('/note?note=n1')
  })

  it('keeps the current task reachable when its encoded note history is too long', () => {
    const project = '/projects/p1?tab=notes&q=' + encodeURIComponent('旅'.repeat(100))
    const note = buildNoteRouteWithReturn('n1', project)
    const task = withReturnPath('/tasks?task=t1', note)
    expect(task.length).toBeGreaterThan(2048)
    const path = withTaskContext(task, 't1')
    expect(path).toBe('/tasks?task=t1')
    expect(readReturnPath('?from=' + encodeURIComponent(path))).toBe(path)
  })

  it('returns from a task only to a selected note', () => {
    expect(readNoteReturnPath(new URL(withReturnPath('/tasks?task=t1', '/note?note=n%201'), 'https://focusgo.local').search))
      .toBe('/note?note=n%201')
    for (const from of ['/note', '/note?note=', '/admin', '//evil.example', '/note?note=n1#fragment']) {
      expect(readNoteReturnPath(`?from=${encodeURIComponent(from)}`)).toBeNull()
    }
  })
})

it('returns to a selected CRM customer without permitting unrelated CRM URLs', () => {
  const from = '/crm?mode=b2c&customer=c%201'
  expect(readReturnPath(new URL(withReturnPath('/focus', from), 'https://focusgo.local').search)).toBe(from)
  expect(readReturnPath(`?from=${encodeURIComponent('/crm')}`)).toBeNull()
  expect(readReturnPath(`?from=${encodeURIComponent('/crm?customer=')}`)).toBeNull()
})
