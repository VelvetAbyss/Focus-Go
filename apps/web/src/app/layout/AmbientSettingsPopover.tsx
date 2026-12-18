import * as Popover from '@radix-ui/react-popover'
import { RotateCcw, Settings2 } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { useI18n } from '../../shared/i18n/useI18n'
import {
  AMBIENT_PREFERENCES_DEFAULTS,
  resetAmbientPreferences,
  setAmbientPreferences,
  useAmbientPreferences,
} from '../../features/focus/ambientPreferences'

/**
 * Small gear next to the scene dropdown. Controls opt-in scenery motion,
 * sheet opacity and optional blur.
 * Live preview is automatic — sliders write to the store, which mirrors CSS vars
 * onto <html>.
 */
const AmbientSettingsPopover = () => {
  const { t, language } = useI18n()
  const prefs = useAmbientPreferences()

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="sidebar-noise-mini__gear"
          aria-label={t('ambient.popover.aria')}
          title={t('ambient.popover.aria')}
        >
          <Settings2 size={13} aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="ambient-prefs-popover"
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={12}
        >
          <header className="ambient-prefs-popover__header">
            <span>{t('ambient.popover.title')}</span>
            <button
              type="button"
              className="ambient-prefs-popover__reset"
              onClick={resetAmbientPreferences}
              aria-label={t('ambient.popover.reset')}
              title={t('ambient.popover.reset')}
            >
              <RotateCcw size={14} aria-hidden="true" />{language === 'zh' ? '重置' : 'Reset'}
            </button>
          </header>

          <div className="flex items-center justify-between gap-3">
            <span className="ambient-prefs-popover__label">{t('settings.ambient.motion.title')}</span>
            <Switch
              aria-label={t('settings.ambient.motion.title')}
              checked={prefs.motionEnabled}
              onCheckedChange={(checked) => setAmbientPreferences({ motionEnabled: checked })}
            />
          </div>

          <label className="ambient-prefs-popover__row">
            <span className="ambient-prefs-popover__label">{t('ambient.popover.opacity')} <small>88–100%</small></span>
            <input
              type="range"
              min={88}
              max={100}
              step={1}
              value={Math.round(prefs.surfaceOpacity * 100)}
              onChange={(event) =>
                setAmbientPreferences({ surfaceOpacity: Number(event.target.value) / 100 })
              }
              aria-label={t('ambient.popover.opacity')}
            />
            <span className="ambient-prefs-popover__value">
              {Math.round(prefs.surfaceOpacity * 100)}%
            </span>
          </label>

          <label className="ambient-prefs-popover__row">
            <span className="ambient-prefs-popover__label">{t('ambient.popover.blur')}</span>
            <input
              type="range"
              min={0}
              max={8}
              step={1}
              value={Math.round(prefs.glassBlur)}
              onChange={(event) =>
                setAmbientPreferences({ glassBlur: Number(event.target.value) })
              }
              aria-label={t('ambient.popover.blur')}
            />
            <span className="ambient-prefs-popover__value">
              {Math.round(prefs.glassBlur)}px
            </span>
          </label>

          <footer className="ambient-prefs-popover__hint">
            {t('ambient.popover.defaultHint')} {Math.round(AMBIENT_PREFERENCES_DEFAULTS.surfaceOpacity * 100)}% ·{' '}
            {AMBIENT_PREFERENCES_DEFAULTS.glassBlur}px
          </footer>

          <Popover.Arrow className="ambient-prefs-popover__arrow" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

export default AmbientSettingsPopover
