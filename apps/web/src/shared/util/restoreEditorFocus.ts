import type { TiptapEditorHTMLElement } from '@tiptap/core'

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

// Native focus can reset a recent click to the first character before ProseMirror
// restores its selection. Let the view restore the DOM selection in the same step.
export function restoreEditorFocus(target: HTMLElement | null | undefined) {
  if (!target?.isConnected) return
  const editor = (target as TiptapEditorHTMLElement).editor
  if (editor) {
    if (!editor.isDestroyed && editor.view.dom === target) editor.view.focus()
  } else {
    target.focus({ preventScroll: true })
  }
}
