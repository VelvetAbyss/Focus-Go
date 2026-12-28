import { restoreCopyFocus, type CopyFocus } from '../../../shared/util/restoreEditorFocus'
import { NoteFind } from '../model/noteMatches'
import NoteFindBar from './NoteFindBar'
import type { JSONContent } from '@tiptap/core'
import { Placeholder } from '@tiptap/extension-placeholder'
import { Selection } from '@tiptap/extensions'
import { Highlight } from '@tiptap/extension-highlight'
import { Color, TextStyle } from '@tiptap/extension-text-style'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Subscript } from '@tiptap/extension-subscript'
import { Superscript } from '@tiptap/extension-superscript'
import { Table } from '@tiptap/extension-table'
import TableCell from '@tiptap/extension-table-cell'
import TableHeader from '@tiptap/extension-table-header'
import TableRow from '@tiptap/extension-table-row'
import { TextAlign } from '@tiptap/extension-text-align'
import { Typography } from '@tiptap/extension-typography'
import { StarterKit } from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { applyNoteCrdt, createNoteCrdt, hasSameNoteCrdtEpoch, isNoteCrdtSnapshot, noteCrdtProjection } from '../../../data/sync/noteCrdt'
import { EditorContent, EditorContext, useEditor } from '@tiptap/react'
import { ArrowLeft, ChevronDown, Download, Ellipsis, Expand, ListTree, FileUp, Info, ListTodo, Minimize2, Palette } from 'lucide-react'
import type { CSSProperties, ReactNode, RefObject } from 'react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { HorizontalRule } from '@/components/tiptap-node/horizontal-rule-node/horizontal-rule-node-extension'
import { ImageUploadNode } from '@/components/tiptap-node/image-upload-node/image-upload-node-extension'
import { cancelPendingNoteImagePaste, NoteClipboard } from '../model/noteClipboard'
import '@/components/tiptap-node/blockquote-node/blockquote-node.scss'
import '@/components/tiptap-node/code-block-node/code-block-node.scss'
import '@/components/tiptap-node/horizontal-rule-node/horizontal-rule-node.scss'
import '@/components/tiptap-node/list-node/list-node.scss'
import '@/components/tiptap-node/image-node/image-node.scss'
import '@/components/tiptap-node/heading-node/heading-node.scss'
import '@/components/tiptap-node/paragraph-node/paragraph-node.scss'
import { useI18n } from '../../../shared/i18n/useI18n'
import { onPrepareAppUpdate } from '../../../shared/runtime/updateLifecycle'
import { BlockquoteButton } from '@/components/tiptap-ui/blockquote-button'
import { CodeBlockButton } from '@/components/tiptap-ui/code-block-button'
import { ImageUploadButton } from '@/components/tiptap-ui/image-upload-button'
import { TextAlignButton } from '@/components/tiptap-ui/text-align-button'
import { UndoRedoButton } from '@/components/tiptap-ui/undo-redo-button'
import { ToolbarGroup, ToolbarSeparator } from '@/components/tiptap-ui-primitive/toolbar'
import { MAX_FILE_SIZE } from '@/lib/tiptap-utils'
import type { NoteFontFamily } from '../../../data/models/types'
import { ensureRichDoc, richDocToMarkdown } from '../model/richTextCodec'
import { ResizableImage } from '../model/resizableImage'
import { markDiscoveryNewTargetSeen, type DiscoveryNewTargetId } from '../../../shared/discovery/discoveryNewTargetActions'
import { matchNoteCommands, NoteCommands, type NoteCommandContext, type NoteCommandId, type NoteTaskIntent } from '../model/noteCommands'
import { NoteCommandMenu } from './NoteCommandMenu'
import { NoteSelectionMenu, NoteMarkButton as MarkButton, NoteLinkPopover } from './NoteSelectionMenu'
import { NoteTextColorMenu } from './NoteTextColorMenu'
import { NoteHeadingDropdownMenu, NoteListDropdownMenu, NoteHighlightMenu } from './NoteFormattingMenus'
import { NoteToolbar } from './NoteToolbar'
import { NoteBlockTools } from './NoteBlockTools'
import { applyNoteBlockType, duplicateSelectedNoteBlocks, runNoteAction, setNoteSelectionFromPointer, toggleNoteMark, NoteBlockMovement } from '../model/noteBlocks'

import { deriveEditedNoteTitle } from '../model/noteListText'
import { ImageUploadSchema } from '../model/imageUploadSchema'

type NoteEditorValue = {
  crdtState?: string
  title: string
  contentMd: string
  contentJson?: Record<string, unknown> | null
  editorMode: 'document'
  tags: string[]
}

type NoteEditorProps = {
  findText?: string
  focusFind?: {id: string; query: string}
  onCloseFind?: () => void
  noteId?: string
  readOnly?: boolean
  value: NoteEditorValue
  appearance?: {
    theme?: 'paper' | 'graphite'
    font?: NoteFontFamily
    fontSize?: number
    lineHeight?: number
    contentWidth?: number
    focusMode?: boolean
    paperBg?: 'beige' | 'white'
    zoom?: number
  }
  onOpenInfo?: () => void
  onOpenAppearance?: () => void
  onImport?: () => void
  onExport?: () => void
  onToggleFullscreen?: () => void
  onCreateTask?: (suggestedTitle: string, intent?: NoteTaskIntent) => void
  taskDialogOpen?: boolean
  onReturn?: () => void
  returnLabel?: string
  onChange: (next: NoteEditorValue, displayed: Pick<NoteEditorValue, 'title' | 'contentMd' | 'contentJson'>) => void
  onPendingChange?: () => void
  copyFocus?: RefObject<CopyFocus | null>
  flushRef?: RefObject<(() => void) | null>
  onImagePaste?: (done: Promise<boolean>) => void
  isFullscreen?: boolean
  surfaceRef?: RefObject<HTMLDivElement | null>
  /** Put the caret in the document once the editor mounts (a note that was just created). */
  autoFocus?: boolean
}

type HeadingNavItem = {
  id: string
  text: string
  level: 1 | 2 | 3
  top: number
}

const PANEL_DISCOVERY_TARGETS = {
  info: 'notes-info-panel',
  appearance: 'notes-appearance-panel',
  import: 'notes-import-panel',
  export: 'notes-export-panel',
} as const satisfies Record<'info' | 'appearance' | 'import' | 'export', DiscoveryNewTargetId>

const ActionButton = ({ icon, label, onClick, panelId }: { icon: ReactNode; label: string; onClick?: () => void; panelId: 'info' | 'appearance' | 'import' | 'export' }) => (
  <button
    type="button"
    className="note-editor__action-button"
    aria-label={label}
    title={label}
    onMouseDown={event => event.preventDefault()}
    onClick={() => {
      markDiscoveryNewTargetSeen(PANEL_DISCOVERY_TARGETS[panelId])
      onClick?.()
    }}
    data-note-panel-trigger={panelId}
  >
    {icon}
    <span>{label}</span>
  </button>
)

const uploadImageAsDataUrl = async (file: File): Promise<string> => {
  if (file.size > MAX_FILE_SIZE) {
    throw new Error(`File size exceeds maximum allowed (${MAX_FILE_SIZE / (1024 * 1024)}MB)`)
  }
  return await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('Failed to read image'))
    reader.onabort = () => reject(new Error('Image read cancelled'))
    reader.readAsDataURL(file)
  })
}

const serializeDoc = (doc: JSONContent | null | undefined) => JSON.stringify(doc ?? null)

const NoteEditor = ({
  value,
  appearance,
  onOpenInfo,
  onOpenAppearance,
  onImport,
  onExport,
  onToggleFullscreen,
  onCreateTask,
  taskDialogOpen = false,
  onReturn,
  returnLabel,
  onChange,
  onPendingChange,
  flushRef,
  onImagePaste,
  noteId,
  isFullscreen = false,
  readOnly = false,
  surfaceRef,
  findText,
  focusFind,
  onCloseFind,
  copyFocus,
  autoFocus = false,
}: NoteEditorProps) => {
  const { language, t } = useI18n()
  const initialDoc = useMemo(() => ensureRichDoc(value.contentJson, value.contentMd), [value.contentJson, value.contentMd])
  // NotePage keys the editor by note ID. One Y.Doc lives for one editor session.
  const [collaborationDoc] = useState(() => noteId && !readOnly ? createNoteCrdt(initialDoc, isNoteCrdtSnapshot(value) ? value.crdtState : null) : null)
  const fontFamily = `var(--note-family-${appearance?.font ?? 'uiSans'})`
  const widthScale = Math.max(0, Math.min(100, appearance?.contentWidth ?? 60)) / 100
  const contentMeasureRem = 64 - widthScale * 30
  const zoomLevel = Math.max(50, Math.min(200, appearance?.zoom ?? 100)) / 100
  const surfaceBg = appearance?.paperBg === 'white' ? 'var(--bg-elevated)' : undefined
  const [pasteError, setPasteError] = useState(false)
  const [readingImages, setReadingImages] = useState(false)
  const [headings, setHeadings] = useState<HeadingNavItem[]>([])
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null)
  const MAX_NAV_ITEMS = 12
  const navCollapsed = headings.length > MAX_NAV_ITEMS
  const topLevel = headings.reduce<number>((level, heading) => Math.min(level, heading.level), 3)
  const navItems = navCollapsed ? headings.filter((h) => h.level === topLevel) : headings
  const resolvedActiveId = useMemo(() => {
    if (!navCollapsed || !activeHeadingId) return activeHeadingId
    const activeIndex = headings.findIndex((h) => h.id === activeHeadingId)
    if (activeIndex === -1) return activeHeadingId
    for (let i = activeIndex; i >= 0; i--) {
      if (headings[i].level === topLevel) return headings[i].id
    }
    return navItems[0]?.id ?? activeHeadingId
  }, [navCollapsed, activeHeadingId, headings, navItems, topLevel])
  const [tocVersion, setTocVersion] = useState(0)
  const editorRootRef = useRef<HTMLDivElement | null>(null)
  const [tools, setTools] = useState<'files' | 'format' | null>(null)
  const filesLabel = language === 'zh' ? '文件操作' : 'File actions'
  useEffect(() => {
    if (!tools) return
    const root = editorRootRef.current
    const closeOutside = (event: Event) => {
      if (!(event.target instanceof Element) || event.target.closest('.note-file-menu, .note-editor__file-toggle, .note-format-extra, .note-format-toggle')) return
      setTools(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      setTools(null)
      root?.querySelector<HTMLButtonElement>(tools === 'files' ? '.note-editor__file-toggle' : '.note-format-toggle')?.focus()
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [tools])
  const commandMenuId = useId()
  const [commandContext, setCommandContext] = useState<NoteCommandContext | null>(null)
  const [commandIndex, setCommandIndex] = useState(0)
  const commandIndexRef = useRef(0)
  const commandHandlersRef = useRef<{
    choose: (id: NoteCommandId, context: NoteCommandContext) => void
    key: (event: KeyboardEvent, context: NoteCommandContext) => boolean
  }>({ choose: () => {}, key: () => false })
  const returnSelectionRef = useRef<{ from: number; to: number } | null>(null)
  const wasTaskDialogOpenRef = useRef(false)
  const localEditRevisionRef = useRef(0)
  const deferredExternalRef = useRef<{ value: NoteEditorValue; doc: JSONContent; key: string; revision: number; dirty: boolean } | null>(null)
  const scrollSyncFrameRef = useRef<number | null>(null)
  const emitTimerRef = useRef<number | null>(null)
  const tocTimerRef = useRef<number | null>(null)
  const pendingDocRef = useRef<JSONContent | null | undefined>(undefined)
  const lastEditorDocRef = useRef(serializeDoc(initialDoc))
  const lastAppliedExternalDocRef = useRef(serializeDoc(initialDoc))
  // Props may arrive while the focused editor still shows an older body.
  // Only advance this baseline after actually applying the incoming text.
  const displayedRef = useRef(value)
  const changeMetaRef = useRef({ onChange, onPendingChange, onImagePaste, value, language })

  useEffect(() => {
    changeMetaRef.current = { onChange, onPendingChange, onImagePaste, value, language }
  }, [onChange, onPendingChange, onImagePaste, value, language])

  const flushEmitChange = useCallback(() => {
    if (pendingDocRef.current === undefined) return
    // A remote merge may arrive during the save debounce. Serialize body and
    // CRDT state from the same current Y.Doc, never an older pending JSON.
    const crdtSnapshot = collaborationDoc ? noteCrdtProjection(collaborationDoc) : null
    const doc = crdtSnapshot ? crdtSnapshot.contentJson : pendingDocRef.current
    pendingDocRef.current = undefined
    if (emitTimerRef.current) {
      window.clearTimeout(emitTimerRef.current)
      emitTimerRef.current = null
    }
    const contentMd = crdtSnapshot ? crdtSnapshot.contentMd : richDocToMarkdown(doc)
    lastEditorDocRef.current = serializeDoc(doc)
    const { onChange: handleChange, value: previous, language: currentLanguage } = changeMetaRef.current
    const displayed = displayedRef.current
    const next: NoteEditorValue = {
      title: deriveEditedNoteTitle(contentMd, displayed, currentLanguage),
      contentMd,
      contentJson: (doc ?? null) as Record<string, unknown> | null,
      ...(crdtSnapshot ? { crdtState: crdtSnapshot.crdtState } : {}),
      editorMode: 'document',
      tags: previous.tags,
    }
    displayedRef.current = next
    handleChange(next, { title: displayed.title, contentMd: displayed.contentMd, contentJson: displayed.contentJson ?? null })
  }, [collaborationDoc])

  useEffect(() => {
    if (!flushRef) return
    flushRef.current = flushEmitChange
    return () => { flushRef.current = null }
  }, [flushRef, flushEmitChange])

  const scheduleEmitChange = useCallback(
    (doc: JSONContent | null | undefined) => {
      if (pendingDocRef.current === undefined) changeMetaRef.current.onPendingChange?.()
      pendingDocRef.current = doc
      if (emitTimerRef.current) window.clearTimeout(emitTimerRef.current)
      emitTimerRef.current = window.setTimeout(() => {
        flushEmitChange()
      }, 420)
    },
    [flushEmitChange],
  )

  useEffect(() => onPrepareAppUpdate(flushEmitChange), [flushEmitChange])

  const scheduleTocRefresh = useCallback(() => {
    if (tocTimerRef.current) window.clearTimeout(tocTimerRef.current)
    tocTimerRef.current = window.setTimeout(() => {
      tocTimerRef.current = null
      setTocVersion((version) => version + 1)
    }, 520)
  }, [])

  useEffect(
    () => () => {
      if (tocTimerRef.current) {
        window.clearTimeout(tocTimerRef.current)
        tocTimerRef.current = null
      }
      flushEmitChange()
    },
    [flushEmitChange],
  )

  // Reload, tab close and app quit skip the unmount flush above: hand the last keystrokes
  // to the page's save queue as soon as the page is being hidden.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushEmitChange()
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', flushEmitChange)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', flushEmitChange)
    }
  }, [flushEmitChange])

  const editor = useEditor({
    immediatelyRender: false,
    editable: !readOnly,
    extensions: [
      NoteFind,
      StarterKit.configure({
        undoRedo: collaborationDoc ? false : { newGroupDelay: 500 },
        horizontalRule: false,
        link: {
          openOnClick: false,
          enableClickSelection: true,
        },
      }),
      HorizontalRule,
      ...(collaborationDoc ? [Collaboration.configure({ document: collaborationDoc })] : []),
      Placeholder.configure({ placeholder: t('notes.editorPlaceholder') }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Highlight.configure({ multicolor: true }),
      TextStyle,
      Color,
      ResizableImage.configure({ maxInlineBytes: MAX_FILE_SIZE }),
      Typography,
      Superscript,
      Subscript,
      Selection,
      ...(readOnly ? [] : [
        NoteBlockMovement,
        NoteClipboard.configure({
          uploadImage: uploadImageAsDataUrl,
          onError: () => setPasteError(true),
          onImagePaste: (done) => {
            setPasteError(false)
            const timer = window.setTimeout(() => setReadingImages(true), 180)
            const committed = done.then((ok) => {
              window.clearTimeout(timer)
              setReadingImages(false)
              flushEmitChange()
              return ok
            })
            changeMetaRef.current.onImagePaste?.(committed)
          },
        }),
        NoteCommands.configure({
          onContext: (context) => setCommandContext((previous) => {
            if (previous?.from === context?.from && previous?.to === context?.to && previous?.query === context?.query) return previous
            commandIndexRef.current = 0
            setCommandIndex(0)
            return context
          }),
          onKey: (event, context) => commandHandlersRef.current.key(event, context),
        }),
      ]),
      Table.configure({
        resizable: false,
      }),
      TableRow,
      TableHeader,
      TableCell,
      readOnly ? ImageUploadSchema : ImageUploadNode.configure({
        accept: 'image/*',
        maxSize: MAX_FILE_SIZE,
        limit: 3,
        upload: uploadImageAsDataUrl,
        onError: (error) => console.error('Upload failed:', error),
      }),
    ],
    editorProps: {
      handleDOMEvents: {
        pointerdown: (view, event) => {
          // Re-entering from a toolbar/panel must use the clicked caret.
          if (!readOnly && editor && !view.hasFocus() && !view.composing) setNoteSelectionFromPointer(editor, event as PointerEvent)
          return false
        },
      },
      attributes: {
        class: 'note-editor__body simple-editor',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-readonly': String(readOnly),
        'aria-label': t('notes.editorPlaceholder'),
      },
      handleKeyDown: (view, event): boolean => {
        if (readOnly || view.composing || event.isComposing || event.keyCode === 229 || event.altKey) return false
        if (!(event.metaKey || event.ctrlKey)) return false
        const key = event.key.toLowerCase()
        const mark = ({ b: 'bold', i: 'italic', u: 'underline', e: 'code', 'shift-s': 'strike', '.': 'superscript', ',': 'subscript' } as Record<string, string>)[`${event.shiftKey ? 'shift-' : ''}${key}`]
        if (editor && mark) {
          event.preventDefault()
          event.stopPropagation()
          return toggleNoteMark(editor, mark)
        }
        // Native select-all can reach the DOM before the editor's selection.
        // Copy and paste immediately following it must use the same range.
        if (editor && key === 'a' && !event.shiftKey && event.target === view.dom) {
          return editor.commands.selectAll()
        }
        if (editor && key === 'd' && !event.shiftKey) {
          event.preventDefault()
          event.stopPropagation()
          return duplicateSelectedNoteBlocks(editor)
        }
        if (key !== 'z' && key !== 'y') return false
        // Explicitly own history keys in this editor, including browsers whose
        // platform detection disagrees with the physical modifier key.
        event.preventDefault()
        event.stopPropagation()
        if (key === 'z' && !event.shiftKey && editor && cancelPendingNoteImagePaste(editor)) return true
        if (key === 'y' || event.shiftKey) editor?.commands.redo()
        else editor?.commands.undo()
        return true
      },

    },
    content: collaborationDoc ? undefined : initialDoc,
    onUpdate: ({ editor, transaction }) => {
      if (readOnly) return
      const syncMeta = transaction?.getMeta(ySyncPluginKey)
      if (collaborationDoc && syncMeta?.isChangeOrigin && !syncMeta.isUndoRedoOperation) {
        scheduleTocRefresh()
        return
      }
      localEditRevisionRef.current += 1
      const nextDoc = editor.getJSON()
      lastEditorDocRef.current = serializeDoc(nextDoc)
      scheduleEmitChange(nextDoc)
      scheduleTocRefresh()
    },
  })

  useEffect(() => {
    if (editor && !readOnly && restoreCopyFocus(copyFocus, noteId, editor)) return
    if (autoFocus && !readOnly && editor) editor.commands.focus('end')
  }, [autoFocus, readOnly, editor, copyFocus, noteId])

  useEffect(() => {
    if (!editor) return
    if (collaborationDoc && value.crdtState && isNoteCrdtSnapshot({ contentJson: value.contentJson, contentMd: value.contentMd, crdtState: value.crdtState }) && hasSameNoteCrdtEpoch(collaborationDoc, value.crdtState)) {
      applyNoteCrdt(collaborationDoc, value.crdtState)
      displayedRef.current = value
      deferredExternalRef.current = null
      return
    }
    const nextDoc = ensureRichDoc(value.contentJson, value.contentMd)
    const nextDocKey = serializeDoc(nextDoc)
    if (nextDocKey === serializeDoc(editor.getJSON())) {
      displayedRef.current = value
      lastAppliedExternalDocRef.current = nextDocKey
      deferredExternalRef.current = null
      return
    }
    if (nextDocKey === lastAppliedExternalDocRef.current) return
    if (nextDocKey === lastEditorDocRef.current) {
      displayedRef.current = value
      lastAppliedExternalDocRef.current = nextDocKey
      return
    }
    const composing = Boolean(editor.view?.composing)
    const focused = editor.isFocused ?? document.activeElement === editor.view?.dom
    if (focused || composing || pendingDocRef.current !== undefined) {
      deferredExternalRef.current = { value, doc: nextDoc, key: nextDocKey, revision: localEditRevisionRef.current, dirty: pendingDocRef.current !== undefined }
      return
    }
    flushEmitChange()
    editor.commands.setContent(nextDoc, { emitUpdate: false })
    displayedRef.current = value
    lastEditorDocRef.current = nextDocKey
    lastAppliedExternalDocRef.current = nextDocKey
    setTocVersion((version) => version + 1)
  }, [editor, flushEmitChange, value, collaborationDoc])

  useEffect(() => {
    if (!editor) return
    let timer: number | undefined
    const reconcileAfterInput = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        if (editor.isDestroyed || editor.isFocused || editor.view.composing) return
        const deferred = deferredExternalRef.current
        flushEmitChange()
        if (!deferred) return
        deferredExternalRef.current = null
        // A remote/parent snapshot must never replace newer local keystrokes.
        if (deferred.dirty || deferred.revision !== localEditRevisionRef.current) return
        if (serializeDoc(editor.getJSON()) === deferred.key) return
        editor.commands.setContent(deferred.doc, { emitUpdate: false })
        displayedRef.current = deferred.value
        lastEditorDocRef.current = deferred.key
        lastAppliedExternalDocRef.current = deferred.key
        setTocVersion((version) => version + 1)
      }, 60)
    }
    editor.on('blur', reconcileAfterInput)
    editor.view.dom.addEventListener('compositionend', reconcileAfterInput)
    return () => {
      window.clearTimeout(timer)
      editor.off('blur', reconcileAfterInput)
      editor.view.dom.removeEventListener('compositionend', reconcileAfterInput)
    }
  }, [editor, flushEmitChange])

  useEffect(() => {
    const closed = wasTaskDialogOpenRef.current && !taskDialogOpen
    wasTaskDialogOpenRef.current = taskDialogOpen
    if (!closed || !editor || !returnSelectionRef.current) return
    const selection = returnSelectionRef.current
    returnSelectionRef.current = null
    const frame = window.requestAnimationFrame(() => {
      if (editor.isDestroyed || !editor.view.dom.isConnected) return
      const size = editor.state.doc.content.size
      editor.chain().focus().setTextSelection({ from: Math.min(selection.from, size), to: Math.min(selection.to, size) }).run()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [editor, taskDialogOpen])

  const requestTask = (intent: NoteTaskIntent = 'task') => {
    if (!editor || !onCreateTask) return
    const selection = editor.state.selection
    returnSelectionRef.current = { from: selection.from, to: selection.to }
    const title = !selection.empty
      ? editor.state.doc.textBetween(selection.from, selection.to, ' ').replace(/\s+/g, ' ').trim().slice(0, 180)
      : ''
    flushEmitChange()
    onCreateTask(title, intent)
  }
  const chooseCommand = (id: NoteCommandId, context: NoteCommandContext) => {
    if (!editor || editor.view.composing) return
    const taskCommand = id === 'task' || id === 'waiting' || id === 'reminder'
    runNoteAction(editor, chain => {
      const cleared = chain.deleteRange({ from: context.from, to: context.to })
      return taskCommand ? cleared : applyNoteBlockType(cleared, id)
    })
    if (taskCommand) requestTask(id)
    setCommandContext(null)
  }
  commandHandlersRef.current = {
    choose: chooseCommand,
    key: (event, context) => {
      const commands = matchNoteCommands(context.query, Boolean(onCreateTask))
      if (!commands.length) return false
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        event.stopPropagation()
        commandIndexRef.current = (commandIndexRef.current + (event.key === 'ArrowDown' ? 1 : -1) + commands.length) % commands.length
        setCommandIndex(commandIndexRef.current)
        return true
      }
      if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        chooseCommand(commands[commandIndexRef.current % commands.length].id, context)
        return true
      }
      return false
    },
  }
  const commands = useMemo(() => commandContext ? matchNoteCommands(commandContext.query, Boolean(onCreateTask)) : [], [commandContext, onCreateTask])
  useEffect(() => {
    if (!editor) return
    const dom = editor.view.dom
    if (!commandContext) {
      dom.removeAttribute('aria-controls')
      dom.removeAttribute('aria-activedescendant')
      dom.removeAttribute('aria-expanded')
      return
    }
    dom.setAttribute('aria-controls', commandMenuId)
    dom.setAttribute('aria-expanded', 'true')
    const active = commands[commandIndex]
    if (active) dom.setAttribute('aria-activedescendant', `${commandMenuId}-${active.id}`)
    else dom.removeAttribute('aria-activedescendant')
  }, [commandContext, commandIndex, commandMenuId, commands, editor])

  useEffect(() => {
    if (!editor) return
    if (!editor.view?.dom) return
    const root = editor.view.dom as HTMLElement
    const nextHeadings: HeadingNavItem[] = Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3')).map((heading, index) => ({
      id: `heading-${index}`,
      text: (heading.textContent ?? '').trim() || `Section ${index + 1}`,
      level: Number(heading.tagName.slice(1)) as 1 | 2 | 3,
      top: heading.offsetTop,
    }))
    setHeadings(nextHeadings)
    setActiveHeadingId((current) => (nextHeadings.some((item) => item.id === current) ? current : nextHeadings[0]?.id ?? null))
  }, [editor, tocVersion])

  useEffect(() => {
    if (!editor) return
    if (!editor.view?.dom) return
    const surface = (surfaceRef?.current ?? editor.view.dom.closest('.note-editor__surface')) as HTMLDivElement | null
    if (!surface) return
    const syncActive = () => {
      if (headings.length === 0) {
        setActiveHeadingId(null)
        return
      }
      const marker = surface.scrollTop + 16
      let current = headings[0].id
      for (const heading of headings) {
        if (heading.top <= marker) current = heading.id
      }
      setActiveHeadingId((previous) => (previous === current ? previous : current))
    }
    const scheduleSyncActive = () => {
      if (scrollSyncFrameRef.current !== null) return
      scrollSyncFrameRef.current = window.requestAnimationFrame(() => {
        scrollSyncFrameRef.current = null
        syncActive()
      })
    }
    scheduleSyncActive()
    surface.addEventListener('scroll', scheduleSyncActive, { passive: true })
    return () => {
      surface.removeEventListener('scroll', scheduleSyncActive)
      if (scrollSyncFrameRef.current !== null) {
        window.cancelAnimationFrame(scrollSyncFrameRef.current)
        scrollSyncFrameRef.current = null
      }
    }
  }, [editor, headings, surfaceRef])

  const handleHeadingJump = (id: string) => {
    if (!editor) return
    if (!editor.view?.dom) return
    const surface = (surfaceRef?.current ?? editor.view.dom.closest('.note-editor__surface')) as HTMLDivElement | null
    if (!surface) return
    const target = headings.find((heading) => heading.id === id)
    if (!target) return
    const prefersReducedMotion = document.documentElement.dataset.motion === 'reduce' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    surface.scrollTo({ top: Math.max(0, target.top - 12), behavior: prefersReducedMotion ? 'auto' : 'smooth' })
  }

  return (
    <div className="note-editor" ref={editorRootRef}>
      {editor && !readOnly ? <><NoteSelectionMenu editor={editor} disabled={taskDialogOpen} /><NoteBlockTools editor={editor} disabled={taskDialogOpen} /></> : null}
      {pasteError && !readingImages ? (
        <div className="note-editor__paste-error" role="alert">
          {t('notes.paste.failed')}
          <button
            type="button"
            onClick={() => {
              setPasteError(false)
              if (editor && !editor.isDestroyed) editor.view.focus()
            }}
            aria-label={t('common.close')}
          >
            ×
          </button>
        </div>
      ) : null}
      {commandContext && editor ? <NoteCommandMenu menuId={commandMenuId} commands={commands} activeIndex={commandIndex} editor={editor} position={commandContext.to}
        onChoose={(id) => commandHandlersRef.current.choose(id, commandContext)} /> : null}
      <div className="note-editor__topbar">
        {onReturn ? (
          <button type="button" className="note-editor__return" onClick={onReturn} aria-label={returnLabel} title={returnLabel}>
            <ArrowLeft size={15} />
            <span>{returnLabel}</span>
          </button>
        ) : null}
        <div className="note-editor__toolbar-wrap">
          {readingImages && editor ? (
            <div className="note-editor__paste-status" role="status">
              {language === 'zh' ? '正在插入图片…' : 'Inserting images…'}
              <button type="button" onClick={() => cancelPendingNoteImagePaste(editor)}>{t('tasks.cancel')}</button>
            </div>
          ) : readOnly ? <span className="px-3 text-meta text-ink-2">{language === 'zh' ? '回收站 · 只读' : 'Trash · Read only'}</span> : <EditorContext.Provider value={{ editor }}>
            <NoteToolbar editor={editor}>
              <ToolbarGroup>
                <NoteHeadingDropdownMenu editor={editor ?? undefined} modal={false} levels={[1, 2, 3]} />
                <NoteListDropdownMenu editor={editor ?? undefined} modal={false} types={['bulletList', 'orderedList', 'taskList']} />
              </ToolbarGroup>
              <ToolbarSeparator />
              <ToolbarGroup>
                <MarkButton editor={editor} type="bold" />
                {editor ? <NoteHighlightMenu editor={editor} /> : null}
                {editor ? <NoteTextColorMenu editor={editor} /> : null}
                <NoteLinkPopover editor={editor} />
              </ToolbarGroup>
              <button type="button" className="note-format-toggle tiptap-button" aria-label={t('notes.selection.more')}
                title={t('notes.selection.more')} aria-expanded={tools === 'format'}
                onClick={() => setTools(tools === 'format' ? null : 'format')}><Ellipsis size={16} /></button>
              {tools === 'format' && (
                <div className="note-format-extra" role="group" aria-label={t('notes.selection.more')}
                  onClick={(event) => { if ((event.target as Element).closest('button:enabled')) setTools(null) }}>
                  <ToolbarGroup>
                    <UndoRedoButton action="undo" />
                    <UndoRedoButton action="redo" />
                  </ToolbarGroup>
                  <ToolbarGroup>
                    <MarkButton editor={editor} type="italic" />
                    <MarkButton editor={editor} type="underline" />
                    <MarkButton editor={editor} type="strike" />
                    <MarkButton editor={editor} type="code" />
                    <MarkButton editor={editor} type="superscript" />
                    <MarkButton editor={editor} type="subscript" />
                  </ToolbarGroup>
                  <ToolbarGroup><BlockquoteButton /><CodeBlockButton /></ToolbarGroup>
                  <ToolbarGroup>
                    <TextAlignButton align="left" />
                    <TextAlignButton align="center" />
                    <TextAlignButton align="right" />
                    <TextAlignButton align="justify" />
                  </ToolbarGroup>
                </div>
              )}
              <ToolbarGroup><ImageUploadButton text={t('notes.add')} /></ToolbarGroup>
            </NoteToolbar>
          </EditorContext.Provider>}
        </div>
        <div className="note-editor__actions">
          {onCreateTask ? (
            <button
              type="button"
              className="note-editor__action-button note-editor__action-button--task"
              aria-label={t('notes.createTask')}
              title={t('notes.createTask')}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => requestTask()}
            >
              <ListTodo size={14} />
              <span>{t('notes.createTask')}</span>
            </button>
          ) : null}
          <button
            type="button"
            className="note-editor__action-button note-editor__action-button--icon"
            aria-label={isFullscreen ? t('notes.exitFullscreen') : t('notes.enterFullscreen')}
            title={isFullscreen ? t('notes.exitFullscreen') : t('notes.enterFullscreen')}
            onMouseDown={event => {
              if (editor?.view.hasFocus() || document.activeElement?.closest('.note-find-bar')) event.preventDefault()
            }}
            onClick={onToggleFullscreen}
          >
            {isFullscreen ? <Minimize2 size={14} /> : <Expand size={14} />}
          </button>
          <ActionButton icon={<Info size={14} />} label={t('notes.info')} panelId="info" onClick={onOpenInfo} />
          <ActionButton icon={<Palette size={14} />} label={t('notes.appearance')} panelId="appearance" onClick={onOpenAppearance} />
          <button type="button" className="note-editor__action-button note-editor__file-toggle"
            aria-label={filesLabel} title={filesLabel} aria-expanded={tools === 'files'}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setTools(tools === 'files' ? null : 'files')}>
            <Download size={14} /><span>{language === 'zh' ? '文件' : 'File'}</span><ChevronDown size={12} />
          </button>
        </div>
        {tools === 'files' && (
          <div className="note-file-menu" role="group" aria-label={filesLabel}>
            {!readOnly && <ActionButton icon={<FileUp size={14} />} label={t('notes.import')} panelId="import"
              onClick={() => { setTools(null); onImport?.() }} />}
            <ActionButton icon={<Download size={14} />} label={t('notes.export')} panelId="export"
              onClick={() => { setTools(null); flushEmitChange(); onExport?.() }} />
          </div>
        )}
      </div>

      {editor && findText && onCloseFind && <NoteFindBar editor={editor} query={findText} focusRequest={focusFind} close={onCloseFind}/>}
      <div
        ref={surfaceRef}
        className="note-editor__surface"
        tabIndex={-1}
        role="region"
        aria-label={language === 'zh' ? '笔记正文' : 'Note body'}
        style={surfaceBg ? { background: surfaceBg } : undefined}
        onMouseDown={(event) => {
          if (!editor || readOnly) return
          const target = event.target as HTMLElement | null
          // If the click already lands inside the actual editable content,
          // let ProseMirror handle it as usual (caret-on-character behavior).
          if (target && target.closest('.ProseMirror')) return
          // Otherwise the user clicked on the surface / bottom spacer / side
          // padding — treat it as "click-to-continue-writing" and put the
          // caret at the very end of the document.
          event.preventDefault()
          editor.chain().focus('end').run()
        }}
      >
        <div
          className="note-editor__content"
          style={
            {
              '--note-content-measure': `${contentMeasureRem}rem`,
              fontFamily,
              zoom: zoomLevel,
              '--note-editor-font-size': `${(appearance?.fontSize ?? 16) / 16}rem`,
              '--note-editor-line-height': `${appearance?.lineHeight ?? 1.5}`,
            } as CSSProperties
          }
        >
          <EditorContext.Provider value={{ editor }}>
            <EditorContent editor={editor} className="simple-editor-content" />
          </EditorContext.Provider>
          <div className="note-editor__bottom-spacer" aria-hidden="true" />
        </div>
      </div>
      {headings.length > 1 && (
        <aside className="note-editor__heading-nav" aria-label={t('notes.tableOfContents')}>
          <ListTree size={16} aria-hidden="true" />
          {navItems.map((heading) => (
            <button
              key={heading.id}
              type="button"
              className={`note-editor__heading-nav-item${resolvedActiveId === heading.id ? ' is-active' : ''}`}
              onClick={() => handleHeadingJump(heading.id)}
              title={heading.text}
              aria-label={heading.text}
              data-level={heading.level}
            >
              <span className="note-editor__heading-nav-bar" />
              <span className="note-editor__heading-nav-label">{heading.text}</span>
            </button>
          ))}
        </aside>
      )}

    </div>
  )
}

export default NoteEditor
