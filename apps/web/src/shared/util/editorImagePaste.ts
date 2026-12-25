import { Extension, type Editor } from '@tiptap/core'
import { Fragment, Slice } from '@tiptap/pm/model'
import { Plugin, PluginKey, Selection, TextSelection, type SelectionBookmark, type Transaction } from '@tiptap/pm/state'

const pendingImages = new PluginKey<Map<symbol, SelectionBookmark>>('notePendingImages')

// A paste is complete when the last bookmark has been inserted or cancelled.
// Waiting for FileReader alone would race the editor transaction and Y.Doc update.
const trackImagePastes = (editor: Editor) => new Promise<boolean>(resolve => {
  let failed = false
  const finish = (ok: boolean) => {
    editor.off('transaction', check)
    editor.off('destroy', destroyed)
    resolve(ok)
  }
  const destroyed = () => finish(false)
  const check = ({ transaction }: { transaction: Transaction }) => {
    if (transaction.getMeta(pendingImages)?.failed) failed = true
    if (!pendingImages.getState(editor.state)?.size) finish(!failed)
  }
  editor.on('transaction', check)
  editor.on('destroy', destroyed)
})

export const hasPendingImagePaste = (editor: Editor) => Boolean(pendingImages.getState(editor.state)?.size)

export const cancelPendingImagePaste = (editor: Editor) => {
  const pending = pendingImages.getState(editor.state)
  const token = pending && [...pending.keys()].at(-1)
  if (!token) return false
  editor.view.dispatch(editor.state.tr.setMeta(pendingImages, { remove: token }))
  return true
}

export const ImagePasteBookmarks = Extension.create({
  name: 'imagePasteBookmarks',
  addProseMirrorPlugins() {
    return [new Plugin<Map<symbol, SelectionBookmark>>({
      key: pendingImages,
      state: {
        init: () => new Map(),
        apply: (tr, previous) => {
          const next = new Map<symbol, SelectionBookmark>()
          for (const [token, bookmark] of previous) {
            const selection = bookmark.resolve(tr.before)
            // Do not resurrect an insertion whose whole target was removed.
            if (tr.mapping.mapResult(selection.from).deletedAcross && tr.mapping.mapResult(selection.to).deletedAcross) continue
            let mapped = bookmark.map(tr.mapping)
            if (tr.docChanged && !selection.empty) {
              if (selection instanceof TextSelection) {
                // Keep typing at either edge outside the replacement.
                const from = tr.mapping.map(selection.from, 1)
                const to = tr.mapping.map(selection.to, -1)
                if (from >= to) continue
                const [anchor, head] = selection.anchor === selection.from ? [from, to] : [to, from]
                mapped = TextSelection.between(tr.doc.resolve(anchor), tr.doc.resolve(head)).getBookmark()
              }
              // Select All maps to the entire new document even if the user
              // already typed over it. Cancel instead of replacing their edit.
              if (!selection.content().eq(mapped.resolve(tr.doc).content())) continue
            }
            next.set(token, mapped)
          }
          const meta = tr.getMeta(pendingImages) as { add?: symbol; remove?: symbol } | undefined
          if (meta?.add) next.set(meta.add, tr.selection.getBookmark())
          if (meta?.remove) next.delete(meta.remove)
          return next
        },
      },
    })]
  },
})

type ImagePasteOptions = {
  uploadImage: (file: File) => Promise<string>
  onError: () => void
  onImagePaste?: (done: Promise<boolean>) => void
  closeHistory: (editor: Editor) => void
}

/** Insert one batch at the original selection, preserving any subsequent caret move. */
export const pasteImageFiles = (editor: Editor, images: File[], options: ImagePasteOptions) => {
  const { view } = editor
  const token = Symbol('paste')
  const first = !pendingImages.getState(view.state)?.size
  view.dispatch(view.state.tr.setMeta(pendingImages, { add: token }))
  if (first) options.onImagePaste?.(trackImagePastes(editor))
  void Promise.all(images.map(file => options.uploadImage(file))).then(sources => {
    if (editor.isDestroyed) return
    const bookmark = pendingImages.getState(view.state)?.get(token)
    if (!bookmark) return
    const target = bookmark.resolve(view.state.doc)
    const keepCaret = view.state.selection.eq(target)
    const fragment = Fragment.fromArray(sources.map(src => editor.schema.nodes.image.create({ src })))
    options.closeHistory(editor)
    const insertion = view.state.tr.replaceRange(target.from, target.to, new Slice(fragment, 0, 0))
    if (keepCaret) insertion.setSelection(Selection.near(insertion.doc.resolve(Math.min(insertion.mapping.map(target.to), insertion.doc.content.size)), -1))
    insertion.setMeta(pendingImages, { remove: token })
    view.dispatch(insertion)
    options.closeHistory(editor)
  }).catch(() => {
    if (editor.isDestroyed || !pendingImages.getState(view.state)?.has(token)) return
    view.dispatch(view.state.tr.setMeta(pendingImages, { remove: token, failed: true }))
    options.onError()
  })
}
