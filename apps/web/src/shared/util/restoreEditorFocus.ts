import type { RefObject } from 'react'
import type { Editor, TiptapEditorHTMLElement } from '@tiptap/core'

// A keyboard shortcut can run before selectionchange. Capture the browser's
// actual anchor and head while the selection still belongs to the editor.
export function syncEditorSelection(target: EventTarget | null) {
  if (!(target instanceof HTMLElement) || !target.matches('.ProseMirror')) return
  const editor = (target as TiptapEditorHTMLElement).editor
  const selection = window.getSelection()
  if (!editor || editor.isDestroyed || editor.view.composing || !selection?.anchorNode || !selection.focusNode) return
  if (!target.contains(selection.anchorNode) || !target.contains(selection.focusNode)) return
  const { view, state } = editor
  const anchor = view.posAtDOM(selection.anchorNode, selection.anchorOffset)
  const head = view.posAtDOM(selection.focusNode, selection.focusOffset)
  if (state.selection.anchor === anchor && state.selection.head === head) return
  // Leave node and block selections to ProseMirror. Preserve backwards text selections.
  if (!state.doc.resolve(anchor).parent.inlineContent || !state.doc.resolve(head).parent.inlineContent) return
  editor.commands.setTextSelection({ from: anchor, to: head })
}

// A conflict copy mounts a fresh editor. Keep its selection local to this
// page and let a dialog return to the replacement of the exact old element.
const replacements = new WeakMap<HTMLElement, HTMLElement>()
export type CopyFocus = {
  id: string
  source: HTMLElement
  focused: boolean
  selection: Editor['state']['selection']
}

export function captureCopyFocus(source: HTMLElement | null | undefined, id: string): CopyFocus | null {
  const editor = (source as TiptapEditorHTMLElement | null)?.editor
  if (!source || !editor || editor.isDestroyed) return null
  const focused = document.activeElement === source
  if (focused) syncEditorSelection(source)
  return { id, source, focused, selection: editor.state.selection }
}

export function restoreCopyFocus(ref: RefObject<CopyFocus | null> | undefined, id: string | null | undefined, editor: Editor) {
  const copy = ref?.current
  if (!ref || !copy || copy.id !== id || editor.isDestroyed) return false
  ref.current = null
  const { selection, source, focused } = copy
  const target = editor.view.dom
  const initial = editor.state.selection
  replacements.set(source, target)
  // Tiptap creates a new schema and attaches the replacement view after
  // rendering. Compare positions in the hydrated document, not node identities.
  requestAnimationFrame(() => {
    if (editor.isDestroyed || !target.isConnected || editor.view.dom !== target) return
    const { doc } = editor.state
    if (document.activeElement === target && !initial.eq(editor.state.selection)) return
    const old = selection.$anchor.doc
    if (old.content.size === doc.content.size && old.textContent === doc.textContent &&
      selection.$anchor.parent.inlineContent && selection.$head.parent.inlineContent) {
      editor.commands.setTextSelection({ from: selection.anchor, to: selection.head })
    }
    if (focused && document.activeElement === document.body) editor.view.focus()
  })
  return true
}

// Native focus can reset a recent click to the first character before ProseMirror
// restores its selection. Let the view restore the DOM selection in the same step.
export function restoreEditorFocus(target: HTMLElement | null | undefined) {
  if (target && !target.isConnected) target = replacements.get(target)
  if (!target?.isConnected) return
  const editor = (target as TiptapEditorHTMLElement).editor
  if (editor) {
    if (!editor.isDestroyed && editor.view.dom === target) editor.view.focus()
  } else {
    target.focus({ preventScroll: true })
  }
}
