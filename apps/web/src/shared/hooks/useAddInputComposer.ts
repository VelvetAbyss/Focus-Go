import { useCallback, useRef, useState } from 'react'

type UseAddInputComposerOptions = {
  onSubmit: (value: string) => Promise<void> | void
}

export const useAddInputComposer = ({ onSubmit }: UseAddInputComposerOptions) => {
  const [value, updateValue] = useState('')
  const revision = useRef(0)
  const pending = useRef(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const setValue = useCallback((next: string) => {
    revision.current++
    updateValue(next)
  }, [])
  const [isShaking, setIsShaking] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const trimmedValue = value.trim()
  const canSubmit = trimmedValue.length > 0

  const triggerShake = useCallback(() => {
    setIsShaking(false)
    requestAnimationFrame(() => setIsShaking(true))
  }, [])

  const clearShake = useCallback(() => {
    setIsShaking(false)
  }, [])

  const submit = useCallback(async () => {
    if (pending.current) return false
    if (!canSubmit) {
      triggerShake()
      inputRef.current?.focus()
      return false
    }

    const submitted = revision.current
    pending.current = true
    setIsSubmitting(true)
    try {
      await onSubmit(trimmedValue)
      // Typing again or switching dates starts a new draft, even for identical text.
      if (revision.current !== submitted) return false
      setValue('')
      const cleared = revision.current
      requestAnimationFrame(() => {
        if (revision.current === cleared && document.activeElement === document.body) {
          inputRef.current?.focus()
        }
      })
      return true
    } finally {
      pending.current = false
      setIsSubmitting(false)
    }
  }, [canSubmit, onSubmit, setValue, trimmedValue, triggerShake])

  return {
    value,
    setValue,
    canSubmit: canSubmit && !isSubmitting,
    isSubmitting,
    isShaking,
    clearShake,
    inputRef,
    submit,
  }
}

