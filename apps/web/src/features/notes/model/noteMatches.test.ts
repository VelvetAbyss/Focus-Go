// @vitest-environment jsdom
import { it, expect } from 'vitest'
import { Editor } from '@tiptap/core'
import { StarterKit } from '@tiptap/starter-kit'
import { NoteFind, noteFindKey, hitExcerpt, literalMatches } from './noteMatches'

it('finds literal punctuation and builds the excerpt from the hit, not the first line', () => {
  expect(literalMatches('c++ [C++]', 'C++')).toEqual([
    { from: 0, to: 3 },
    { from: 5, to: 8 },
  ])
  expect(hitExcerpt('start'.repeat(40) + 'Answer here', 'answer', 'first')).toMatch(/^….*Answer here$/)
  expect(hitExcerpt('title', 'other', 'first')).toBe('first')
})
it('matches across bold text and wraps backward without writing markup into the note or adding undo steps', () => {
  const editor = new Editor({
    extensions: [StarterKit, NoteFind],
    content: '<p>Sh<strong>ip</strong>ping</p><p>SHIPPING</p>',
  })
  try {
    const html = editor.getHTML()
    const dispatch = (action: object) =>
      editor.view.dispatch(editor.state.tr.setMeta(noteFindKey, action).setMeta('addToHistory', false))
    dispatch({ query: 'shipping' })
    expect(noteFindKey.getState(editor.state)?.hits).toHaveLength(2)
    dispatch({ delta: -1 })
    expect(noteFindKey.getState(editor.state)?.index).toBe(1)
    expect(editor.getHTML()).toBe(html)
    dispatch({ query: '' })
    expect(editor.view.dom.querySelector('.note-hit')).toBeNull()
    expect(editor.can().undo()).toBe(false)
  } finally {
    editor.destroy()
  }
})
