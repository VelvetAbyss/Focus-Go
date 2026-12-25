import { Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import { ImagePasteBookmarks, pasteImageFiles } from '../../../shared/util/editorImagePaste'
import { getPastedImageFiles } from '../../../shared/util/clipboard'
import { closeNoteHistory, runNoteAction } from './noteBlocks'

export { cancelPendingImagePaste as cancelPendingNoteImagePaste } from '../../../shared/util/editorImagePaste'

// Spreadsheet text uses quoted cells for embedded tabs, newlines and quotes.
export const parseNoteTsv = (text: string): string[][] | null => {
  if (!text.includes('\t')) return null
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  const source = text.replace(/\r\n?/g, '\n')
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    if (char === '"' && (quoted || cell === '')) {
      if (quoted && source[i + 1] === '"') { cell += '"'; i++ }
      else quoted = !quoted
    } else if (!quoted && (char === '\t' || char === '\n')) {
      row.push(cell); cell = ''
      if (char === '\n') { rows.push(row); row = [] }
    } else cell += char
  }
  if (quoted) return null
  if (cell || row.length) { row.push(cell); rows.push(row) }
  const width = rows.reduce((width, row) => Math.max(width, row.length), 0)
  if (rows.length < 2 || width < 2) return null
  return rows.map(row => [...row, ...Array<string>(width - row.length).fill('')])
}

export const NoteClipboard = Extension.create<{
  uploadImage: (file: File) => Promise<string>
  onError: () => void
  onImagePaste?: (done: Promise<boolean>) => void
}>({
  name: 'noteClipboard',
  priority: 1100,
  addOptions: () => ({ uploadImage: async () => '', onError: () => {} }),
  addExtensions: () => [ImagePasteBookmarks],
  addProseMirrorPlugins() {
    const editor = this.editor
    let plainPaste = false
    let pastingPlain = false
    return [new Plugin({
      props: {
        handleKeyDown: (_view, event) => {
          plainPaste = (event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'v'
          return false
        },
        clipboardTextSerializer: slice => slice.content.textBetween(0, slice.content.size, '\n\n', '\n').replace(/\r\n?/g, '\n'),
        handleDOMEvents: {
          paste: () => {
            pastingPlain = plainPaste
            plainPaste = false
            closeNoteHistory(editor)
            // Native rich HTML/text paste is synchronous; keep it one undo step.
            queueMicrotask(() => { pastingPlain = false; if (!editor.isDestroyed) closeNoteHistory(editor) })
            return false
          },
        },
        handlePaste: (view, event, slice) => {
          if (pastingPlain) {
            event.preventDefault()
            view.dispatch(view.state.tr.replaceSelection(slice).setMeta('preventAutolink', true).scrollIntoView())
            return true
          }
          const html = event.clipboardData?.getData('text/html') ?? ''
          // Let ProseMirror preserve HTML marks, table headers and mixed blocks.
          if (html) return false
          const images = getPastedImageFiles(event)
          if (images.length) {
            event.preventDefault()
            pasteImageFiles(editor, images, { ...this.options, closeHistory: closeNoteHistory })
            return true
          }
          if (view.state.selection.$from.parent.type.spec.code || editor.isActive('table')) return false
          const rows = parseNoteTsv(event.clipboardData?.getData('text/plain') ?? '')
          if (!rows) return false
          event.preventDefault()
          return runNoteAction(editor, chain => chain.insertContent({
            type: 'table', content: rows.map(row => ({ type: 'tableRow', content: row.map(text => ({
              type: 'tableCell', content: [{ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) }],
            })) })),
          }))
        },
      },
    })]
  },
})
