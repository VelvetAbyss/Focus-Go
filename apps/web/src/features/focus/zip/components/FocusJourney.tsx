import { memo, type CSSProperties } from 'react'
import { useMotionPreference } from '../../../../shared/prefs/useMotionPreference'
import artwork from './focusJourney.svg?raw'
import './focusJourney.css'

// Inline only the bundled, static illustration so its inks inherit the app theme.
// Keep the SVG mounted across ticks: progress and playback live on the wrapper.
const Scene = memo(function Scene() {
  return <div className="focus-journey__scene" dangerouslySetInnerHTML={{ __html: artwork }} />
})

type Phase = 'idle' | 'running' | 'paused' | 'completed'

export function FocusJourney({ progress, phase }: { progress: number; phase: Phase }) {
  const { reduceMotion } = useMotionPreference()
  const fraction = Math.min(1, Math.max(0, progress))
  const distance = reduceMotion && phase !== 'completed' ? 0 : fraction
  return (
    <div
      className="focus-journey"
      aria-hidden="true"
      data-phase={phase}
      data-started={!reduceMotion && (phase === 'running' || phase === 'paused') || undefined}
      data-moving={!reduceMotion && phase === 'running' || undefined}
      style={{ '--train-x': `${216 + distance * 279}px`, '--progress': fraction } as CSSProperties}
    >
      <Scene />
      <div className="focus-journey__track" />
    </div>
  )
}
