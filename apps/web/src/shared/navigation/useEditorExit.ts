import { createContext, useContext, useLayoutEffect } from 'react'

type EditorExit = {
  onSaving: (busy: boolean) => void
  requestedKey?: string
  stay: () => void
}

// Only full-page editors participate. Embedded widgets keep their own navigation.
export const EditorExitContext = createContext<EditorExit | null>(null)

export function useEditorExit(hold: boolean) {
  const exit = useContext(EditorExitContext)
  const onSaving = exit?.onSaving
  useLayoutEffect(() => {
    if (!hold || !onSaving) return
    onSaving(true)
    return () => onSaving(false)
  }, [hold, onSaving])
  return hold && exit?.requestedKey ? exit : null
}
