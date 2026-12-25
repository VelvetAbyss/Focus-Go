import { useEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import type { Habit } from '../../../data/models/types'
import { HABIT_COLORS, HABIT_ICONS, type HabitDraft } from '../model/habitSchema'
import { useHabitsI18n } from '../habitsI18n'

type HabitFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (draft: HabitDraft) => Promise<void>
  initialHabit?: Habit | null
}

export const HabitFormDialog = ({ open, onOpenChange, onSubmit, initialHabit }: HabitFormDialogProps) => {
  const i18n = useHabitsI18n()
  const trigger = useRef<HTMLElement | null>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const [more, setMore] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [selectedColor, setSelectedColor] = useState<string>(HABIT_COLORS[0])
  const [selectedIcon, setSelectedIcon] = useState<string>(HABIT_ICONS[0])
  const [error, setError] = useState('')
  const [saveFailed, setSaveFailed] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(initialHabit?.title ?? '')
    setDescription(initialHabit?.description ?? '')
    setSelectedColor(initialHabit?.color ?? HABIT_COLORS[0])
    setSelectedIcon(initialHabit?.icon ?? HABIT_ICONS[0])
    setError('')
    setSaveFailed(false)
  }, [initialHabit, open])

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (saving) return
    if (!name.trim()) {
      nameInput.current?.focus()
      setError(i18n.formValidationName)
      return
    }
    setSaveFailed(false)
    setSaving(true)
    try {
      await onSubmit({
        title: name.trim(),
        description: description.trim(),
        icon: selectedIcon,
        color: selectedColor,
        type: initialHabit?.type ?? 'boolean',
        freezesAllowed: initialHabit?.freezesAllowed ?? 1,
        target: initialHabit?.target,
      })
      onOpenChange(false)
    } catch {
      setSaveFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (!saving) onOpenChange(next) }}>
      <DialogContent
        className="habit-dialog__panel gap-0 p-0"
        closeLabel={i18n.formCancel}
        aria-describedby={undefined}
        onOpenAutoFocus={event => {
          event.preventDefault()
          trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          nameInput.current?.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={event => {
          event.preventDefault()
          trigger.current?.focus({ preventScroll: true })
        }}
      >
        <div className="habit-dialog__content">
          <DialogTitle className="habit-dialog__title">
            {initialHabit ? i18n.formTitleEdit : i18n.formTitleCreate}
          </DialogTitle>
          <form onSubmit={(event) => void handleSubmit(event)}>
            <div className="habit-dialog__preview">
              <div className="habit-dialog__preview-label">{i18n.formPreview}</div>
              <div className="habit-dialog__preview-row">
                <span
                  className="habit-dialog__preview-icon"
                  key={selectedIcon}
                >
                  {selectedIcon}
                </span>
                <div>
                  <div className="habit-dialog__preview-title">{name || i18n.formName}</div>
                  <div className="habit-dialog__preview-description">{description || i18n.formDescription}</div>
                </div>
              </div>
            </div>
            <div className="habit-dialog__field">
              <label className="habit-dialog__label" htmlFor="habit-name-input">{i18n.formName}</label>
              <input disabled={saving}
                ref={nameInput}
                id="habit-name-input"
                aria-invalid={!!error}
                aria-describedby={error ? 'habit-name-error' : undefined}
                type="text"
                value={name}
                onChange={(event) => {
                  setName(event.target.value)
                  if (error) setError('')
                }}
                placeholder={i18n.formNamePlaceholder}
                className="habit-dialog__input"
              />
              {error ? <p id="habit-name-error" role="alert" className="habit-dialog__error">{error}</p> : null}
            </div>
            <div className="habit-dialog__field">
              <label className="habit-dialog__label" htmlFor="habit-description-input">{i18n.formDescription}</label>
              <textarea disabled={saving}
                id="habit-description-input"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder={i18n.formDescriptionPlaceholder}
                rows={3}
                className="habit-dialog__textarea"
              />
            </div>
            <div className="habit-dialog__field">
              <label className="habit-dialog__label">{i18n.formIcon}</label>
              <div className="habit-dialog__icon-grid">
                {HABIT_ICONS.slice(0, more ? undefined : 8).map((icon) => (
                  <button disabled={saving}
                    key={icon}
                    aria-pressed={selectedIcon === icon}
                    type="button"
                    onClick={() => setSelectedIcon(icon)}
                    className={`habit-dialog__icon-swatch ${selectedIcon === icon ? 'is-active' : ''}`}
                  >
                    {icon}
                  </button>
                ))}
              </div>
            </div>
            <div className="habit-dialog__field">
              <label className="habit-dialog__label">{i18n.formColor}</label>
              <div className="habit-dialog__color-grid">
                {HABIT_COLORS.slice(0, more ? undefined : 6).map((color, index) => (
                  <button disabled={saving}
                    key={color}
                    aria-label={`${i18n.formColor} ${index + 1} · ${color}`}
                    aria-pressed={selectedColor === color}
                    type="button"
                    onClick={() => setSelectedColor(color)}
                    className={`habit-dialog__color-swatch ${selectedColor === color ? 'is-active' : ''}`}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
            </div>
            <button className="habit-extra" aria-expanded={more} type="button" onClick={() => setMore(value => !value)}>{i18n.formIcon} · {i18n.formColor} {more ? '−' : '+'}</button>
            {saveFailed && <p className="habit-dialog__error fg-reveal" role="alert">{i18n.formSaveFailed}</p>}
            <div className="habit-dialog__actions">
              <button type="button" disabled={saving} onClick={() => onOpenChange(false)} className="habit-dialog__button habit-dialog__button--secondary">
                {i18n.formCancel}
              </button>
              <button type="submit" className="habit-dialog__button habit-dialog__button--primary fg-action" disabled={saving} aria-busy={saving}>
                {initialHabit ? i18n.formSubmitSave : i18n.formSubmitCreate}
              </button>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  )
}
