import type { CSSProperties } from 'react'
import NumberFlow, { NumberFlowGroup } from '@number-flow/react'
import { useMemo } from 'react'
import { usePreferences } from '../prefs/usePreferences'

import type { Format, Trend, Value } from '@number-flow/react'

// Keep all changing digits on the same beat, including carries such as 99 → 100.
const slide = { duration: 325, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
const fade = { duration: 220, easing: 'ease-out' }

export type AppNumberProps = {
  value: Value
  prefix?: string
  suffix?: string
  format?: Format
  trend?: Trend
  animated?: boolean
  className?: string
  style?: CSSProperties
  title?: string
  'aria-label'?: string
  'aria-hidden'?: boolean
}

export const AppNumber = ({
  value,
  prefix,
  suffix,
  format,
  trend,
  animated = true,
  className,
  style,
  title,
  ...aria
}: AppNumberProps) => {
  const { language, numberAnimationsEnabled, uiAnimationsEnabled } = usePreferences()

  const locales = useMemo<Intl.LocalesArgument>(() => (language === 'zh' ? 'zh-CN' : 'en-US'), [language])

  const flowAnimated = uiAnimationsEnabled && numberAnimationsEnabled && animated

  return (
    <NumberFlow
      className={className}
      style={style}
      title={title}
      value={value}
      locales={locales}
      format={{ useGrouping: false, ...(format ?? {}) }}
      prefix={prefix}
      suffix={suffix}
      animated={flowAnimated}
      respectMotionPreference
      transformTiming={slide}
      spinTiming={slide}
      opacityTiming={fade}
      trend={trend}
      {...aria}
    />
  )
}

export const AppNumberGroup = NumberFlowGroup
