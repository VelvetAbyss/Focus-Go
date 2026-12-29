import { restoreCopyFocus, type CopyFocus } from '../../../shared/util/restoreEditorFocus'
import type { RefObject } from 'react'
import type { JSONContent } from '@tiptap/core'
import { Placeholder } from '@tiptap/extension-placeholder'
import { Selection } from '@tiptap/extensions'
import { TableKit } from '@tiptap/extension-table'
import { TextAlign } from '@tiptap/extension-text-align'
import { Color, TextStyle } from '@tiptap/extension-text-style'
import { Highlight } from '@tiptap/extension-highlight'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Subscript } from '@tiptap/extension-subscript'
import { Superscript } from '@tiptap/extension-superscript'
import { Typography } from '@tiptap/extension-typography'
import { StarterKit } from '@tiptap/starter-kit'
import { EditorContent, EditorContext, useEditor } from '@tiptap/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { closeHistory } from '@tiptap/pm/history'
import { useI18n } from '../../../shared/i18n/useI18n'
import { ImagePasteBookmarks, cancelPendingImagePaste, pasteImageFiles } from '../../../shared/util/editorImagePaste'
import { HorizontalRule } from '@/components/tiptap-node/horizontal-rule-node/horizontal-rule-node-extension'
import { getPastedImageFiles } from '../../../shared/util/clipboard'
import '@/components/tiptap-node/blockquote-node/blockquote-node.scss'
import '@/components/tiptap-node/code-block-node/code-block-node.scss'
import '@/components/tiptap-node/horizontal-rule-node/horizontal-rule-node.scss'
import '@/components/tiptap-node/list-node/list-node.scss'
import '@/components/tiptap-node/image-node/image-node.scss'
import '@/components/tiptap-node/paragraph-node/paragraph-node.scss'
import { BlockquoteButton } from '@/components/tiptap-ui/blockquote-button'
import { CodeBlockButton } from '@/components/tiptap-ui/code-block-button'
import { ColorHighlightPopover } from '@/components/tiptap-ui/color-highlight-popover'
import { HeadingDropdownMenu } from '@/components/tiptap-ui/heading-dropdown-menu'
import { ListDropdownMenu } from '@/components/tiptap-ui/list-dropdown-menu'
import { MarkButton } from '@/components/tiptap-ui/mark-button'
import { LinkPopover } from '@/components/tiptap-ui/link-popover'
import { UndoRedoButton } from '@/components/tiptap-ui/undo-redo-button'
import { Toolbar, ToolbarGroup, ToolbarSeparator } from '@/components/tiptap-ui-primitive/toolbar'
import { ResizableImage } from '../../notes/model/resizableImage'
import { ensureRichDoc, richDocToMarkdown } from '../../notes/model/richTextCodec'

export type DiaryEditorValue = {
  contentMd: string
  contentJson?: Record<string, unknown> | null
}

type DiaryEditorProps = {
  value: DiaryEditorValue
  placeholder?: string
  onChange: (next: DiaryEditorValue) => void
  onFlush?: () => void
  onImagePaste?: (done: Promise<boolean>) => void
  copyFocus?: RefObject<CopyFocus | null>
  flushRef?: RefObject<(() => void) | null>
  /** Changes to a new id when a freshly created entry should take the caret. */
  autoFocusKey?: string | null
}

const DEBOUNCE_MS = 600
const MAX_PASTED_IMAGE_SIZE = 10 * 1024 * 1024

const uploadImageAsDataUrl = async (file: File): Promise<string> => {
  if (file.size > MAX_PASTED_IMAGE_SIZE) {
    throw new Error(`File size exceeds maximum allowed (${MAX_PASTED_IMAGE_SIZE / (1024 * 1024)}MB)`)
  }
  return await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = reader.onabort = () => reject(new Error('Failed to read image'))
    reader.readAsDataURL(file)
  })
}

const DiaryEditor = ({ value, placeholder, onChange, onFlush, onImagePaste, flushRef, copyFocus, autoFocusKey = null }: DiaryEditorProps) => {
  const { t, language } = useI18n()
  const [readingImages, setReadingImages] = useState(false)
  const [pasteError, setPasteError] = useState(false)
  const initialDoc = useMemo(() => ensureRichDoc(value.contentJson, value.contentMd, { allowInlineImages: true }), [value.contentJson, value.contentMd])
  const pendingDocRef = useRef<JSONContent | null | undefined>(undefined)
  const emitTimerRef = useRef<number | null>(null)
  const changeMetaRef = useRef({ onChange, onImagePaste })
  const shouldSkipSyncRef = useRef(false)

  useEffect(() => {
    changeMetaRef.current = { onChange, onImagePaste }
  }, [onChange, onImagePaste])

  const flushEmit = useCallback(() => {
    const doc = pendingDocRef.current
    if (doc === undefined) return
    pendingDocRef.current = undefined
    if (emitTimerRef.current) {
      window.clearTimeout(emitTimerRef.current)
      emitTimerRef.current = null
    }
    const contentMd = richDocToMarkdown(doc)
    changeMetaRef.current.onChange({
      contentMd,
      contentJson: (doc ?? null) as Record<string, unknown> | null,
    })
    onFlush?.()
  }, [onFlush])

  const scheduleEmit = useCallback(
    (doc: JSONContent | null | undefined) => {
      pendingDocRef.current = doc
      if (emitTimerRef.current) window.clearTimeout(emitTimerRef.current)
      emitTimerRef.current = window.setTimeout(() => {
        flushEmit()
      }, DEBOUNCE_MS)
    },
    [flushEmit],
  )

  useEffect(() => {
    if (!flushRef) return
    flushRef.current = flushEmit
    return () => { if (flushRef.current === flushEmit) flushRef.current = null }
  }, [flushEmit, flushRef])
  useEffect(() => () => { flushEmit() }, [flushEmit])

  // Reload, tab close and app quit skip unmount: hand over the last keystrokes as the page hides.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushEmit()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', flushEmit)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', flushEmit)
    }
  }, [flushEmit])

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        horizontalRule: false,
        link: { openOnClick: false, enableClickSelection: true },
      }),
      HorizontalRule,
      Placeholder.configure({ placeholder: placeholder ?? 'Write your thoughts...' }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Highlight.configure({ multicolor: true }),
      // The shared Markdown decoder can emit these nodes and marks. An
      // unknown table node makes Tiptap reject the whole recovered entry.
      TableKit,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      TextStyle,
      Color,
      ImagePasteBookmarks,
      ResizableImage.configure({ maxInlineBytes: MAX_PASTED_IMAGE_SIZE }),
      Typography,
      Superscript,
      Subscript,
      Selection,
    ],
    editorProps: {
      attributes: { class: 'note-editor__body simple-editor' },
      handleKeyDown: (view, event): boolean => {
        if (!editor || event.isComposing || view.composing || event.altKey || !(event.ctrlKey || event.metaKey)) return false
        const key = event.key.toLowerCase()
        if (key !== 'z' && key !== 'y') return false
        // Use the pressed modifier even if the browser reports another platform.
        event.preventDefault()
        event.stopPropagation()
        if (key === 'y' || event.shiftKey) editor.commands.redo()
        else if (!cancelPendingImagePaste(editor)) editor.commands.undo()
        return true
      },
      handlePaste: (_view, event, slice): boolean => {
        if (!editor) return false
        const imageFiles = getPastedImageFiles(event)
        if (!imageFiles.length && !event.clipboardData?.getData('text/html')) return false
        // A clipboard can provide the same image as both HTML and a file.
        // Keep the complete parsed slice, including any surrounding table/text.
        let keepRichPaste = false
        slice.content.descendants(node => {
          if (node.type.name === 'image') {
            const { src, caption } = node.attrs
            const mixed = slice.content.childCount > 1 || Boolean(caption)
            if (/^data:image\//i.test(src) || (mixed && /^https?:\/\//i.test(src))) keepRichPaste = true
          }
          return !keepRichPaste
        })
        if (keepRichPaste) {
          // ProseMirror inserts the rich slice synchronously after this hook.
          // Journal that transaction too, before allowing navigation.
          setPasteError(false)
          changeMetaRef.current.onImagePaste?.(Promise.resolve().then(() => {
            if (editor.isDestroyed) return false
            flushEmit()
            return true
          }))
          return false
        }
        if (!imageFiles.length) return false

        event.preventDefault()
        pasteImageFiles(editor, imageFiles, {
          uploadImage: uploadImageAsDataUrl,
          closeHistory: current => current.view.dispatch(closeHistory(current.state.tr)),
          onError: () => setPasteError(true),
          onImagePaste: done => {
            setPasteError(false)
            const timer = window.setTimeout(() => setReadingImages(true), 180)
            const inserted = done.then(ok => {
              window.clearTimeout(timer)
              if (editor.isDestroyed) return false
              setReadingImages(false)
              flushEmit()
              return ok
            })
            changeMetaRef.current.onImagePaste?.(inserted)
          },
        })
        return true
      },
    },
    content: initialDoc,
    onUpdate: ({ editor }) => {
      shouldSkipSyncRef.current = true
      scheduleEmit(editor.getJSON())
    },
  })

  useEffect(() => {
    if (!editor) return
    if (shouldSkipSyncRef.current) {
      shouldSkipSyncRef.current = false
      return
    }
    flushEmit()
    const nextDoc = ensureRichDoc(value.contentJson, value.contentMd, { allowInlineImages: true })
    editor.commands.setContent(nextDoc, { emitUpdate: false })
  }, [editor, flushEmit, value.contentJson, value.contentMd])

  // Declared after the content sync so the caret lands in the new entry's document.
  useEffect(() => {
    if (editor && restoreCopyFocus(copyFocus, autoFocusKey, editor)) return
    if (autoFocusKey && editor) editor.commands.focus('end')
  }, [autoFocusKey, editor, copyFocus])

  return (
    <div className="note-editor diary-editor">
      {(readingImages || pasteError) && editor && (
        <div className="diary-editor__paste fg-reveal" role={readingImages ? 'status' : 'alert'}>
          <span className="fg-action" aria-busy={readingImages}>{readingImages ? (language === 'zh' ? '正在插入图片…' : 'Inserting images…') : t('notes.paste.failed')}</span>
          <button type="button" onClick={() => {
            if (readingImages) cancelPendingImagePaste(editor)
            else setPasteError(false)
            editor.commands.focus()
          }}>{readingImages ? t('tasks.cancel') : t('common.close')}</button>
        </div>
      )}
      {/* Floating toolbar — absolutely positioned, does NOT occupy flex height */}
      <div className="diary-editor__floating-toolbar">
        <div className="note-editor__toolbar-wrap">
          <EditorContext.Provider value={{ editor }}>
            <Toolbar className="note-editor__toolbar-inline">
              <ToolbarGroup>
                <UndoRedoButton action="undo" />
                <UndoRedoButton action="redo" />
              </ToolbarGroup>
              <ToolbarSeparator />
              <ToolbarGroup>
                <HeadingDropdownMenu modal={false} levels={[1, 2, 3]} />
                <ListDropdownMenu modal={false} types={['bulletList', 'orderedList', 'taskList']} />
                <BlockquoteButton />
                <CodeBlockButton />
              </ToolbarGroup>
              <ToolbarSeparator />
              <ToolbarGroup>
                <MarkButton type="bold" />
                <MarkButton type="italic" />
                <MarkButton type="strike" />
                <MarkButton type="code" />
                <MarkButton type="underline" />
                <ColorHighlightPopover />
                <LinkPopover />
              </ToolbarGroup>
            </Toolbar>
          </EditorContext.Provider>
        </div>
      </div>

      {/* Scrollable surface — now fills full diary-editor height */}
      <div className="note-editor__surface diary-editor__surface">
        <div className="note-editor__content">
          <EditorContext.Provider value={{ editor }}>
            <EditorContent editor={editor} className="simple-editor-content" />
          </EditorContext.Provider>
        </div>
      </div>
    </div>
  )
}

export default DiaryEditor
