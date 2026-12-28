export type TrainPalette = 'sunset' | 'morning' | 'night'
export type SpringPalette = 'day' | 'dusk' | 'night'
export type Miniature = 'window' | 'stamp' | 'paper'
const DEFAULT_FRAMING: Miniature = 'stamp'

// Auto (panorama), retired manual placement and missing preferences use today's stamp.
function normalizeFraming(value: unknown): Miniature {
  return value === 'window' || value === 'paper' || value === 'stamp' ? value : DEFAULT_FRAMING
}

export const TRAIN_DEFAULTS = {
  speed: .65, billow: 65, detail: 75, steam: 100,
  trainScale: 100, opacity: 84,
  railOffset: 0, cloudLevel: 65,
}
export type TrainSettings = typeof TRAIN_DEFAULTS
export type TrainSetting = keyof TrainSettings
export const TRAIN_RANGES: Record<TrainSetting, { min: number; max: number; step: number }> = {
  speed: { min: 0, max: 1.6, step: .05 },
  billow: { min: 0, max: 100, step: 1 },
  detail: { min: 0, max: 100, step: 1 },
  steam: { min: 0, max: 150, step: 5 },
  trainScale: { min: 65, max: 170, step: 5 },
  opacity: { min: 20, max: 100, step: 1 },
  railOffset: { min: -12, max: 12, step: 1 },
  cloudLevel: { min: 0, max: 100, step: 1 },
}
export const SPRING_NUMERIC_DEFAULTS = {
  speed: .65, opacity: 84,
  zoom: 100, clouds: 65, texture: 55,
}
export type SpringNumericSetting = keyof typeof SPRING_NUMERIC_DEFAULTS
export const SPRING_RANGES = {
  speed: { min: 0, max: 1.5, step: .05 },
  opacity: TRAIN_RANGES.opacity,
  zoom: { min: 75, max: 150, step: 5 }, clouds: { min: 0, max: 100, step: 5 }, texture: { min: 0, max: 100, step: 5 },
} satisfies Record<SpringNumericSetting, { min: number; max: number; step: number }>
export type SpringSettings = typeof SPRING_NUMERIC_DEFAULTS & {
  palette: SpringPalette | 'auto'; paused: boolean; plane: boolean; framing: Miniature
}
export const SPRING_DEFAULTS: SpringSettings = {
  ...SPRING_NUMERIC_DEFAULTS, palette: 'auto', paused: false, plane: true, framing: DEFAULT_FRAMING,
}
export type HeaderScene = TrainSettings & {
  mode: 'cloudtrain' | 'spring' | 'desk'; palette: TrainPalette | 'auto'; paused: boolean
  framing: Miniature
  spring: SpringSettings
}
export type HeaderScenePatch = Omit<Partial<HeaderScene>, 'spring'> & { spring?: Partial<SpringSettings> }
export const DEFAULT_HEADER_SCENE: HeaderScene = {
  ...TRAIN_DEFAULTS, mode: 'cloudtrain', palette: 'auto', paused: false, framing: DEFAULT_FRAMING,
  spring: { ...SPRING_DEFAULTS },
}

function normalizeSpring(value: unknown): SpringSettings {
  const saved = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const spring = { ...SPRING_DEFAULTS }
  for (const key of Object.keys(SPRING_RANGES) as SpringNumericSetting[]) {
    const number = saved[key], range = SPRING_RANGES[key]
    if (typeof number === 'number' && Number.isFinite(number)) spring[key] = Math.min(range.max, Math.max(range.min, number))
  }
  if (saved.palette === 'day' || saved.palette === 'dusk' || saved.palette === 'night') spring.palette = saved.palette
  spring.framing = normalizeFraming(saved.framing)
  spring.paused = saved.paused === true
  spring.plane = saved.plane !== false
  return spring
}

/** Read the supported scene settings and ignore retired dimensions and offsets. */
export function normalizeHeaderScene(value: unknown): HeaderScene {
  const saved = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const scene = { ...DEFAULT_HEADER_SCENE }
  scene.mode = saved.mode === 'desk' || saved.mode === 'spring' ? saved.mode : 'cloudtrain'
  scene.spring = normalizeSpring(saved.spring)
  if (saved.palette === 'auto' || saved.palette === 'sunset' || saved.palette === 'morning' || saved.palette === 'night') scene.palette = saved.palette
  scene.framing = normalizeFraming(saved.framing)
  scene.paused = saved.paused === true
  for (const key of Object.keys(TRAIN_RANGES) as TrainSetting[]) {
    const number = saved[key], range = TRAIN_RANGES[key]
    if (typeof number === 'number' && Number.isFinite(number)) scene[key] = Math.min(range.max, Math.max(range.min, number))
  }
  return scene
}
