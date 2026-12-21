import { useCallback, useRef, type CSSProperties } from 'react'
import { useThreeSurface } from '../../../shared/three/useThreeSurface'
import type { SurfaceModule } from '../../../shared/three/surface'
import type { SkyParams } from './skyModel'

const css = ([r, g, b]: [number, number, number]) => `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`

/**
 * The painted sky behind the weather card. A CSS gradient in the same palette
 * sits underneath, so the card reads correctly before three.js has loaded (or
 * if WebGL is unavailable); the canvas fades in over it once it draws.
 */
const WeatherSky = ({ params }: { params: SkyParams }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const load = useCallback(
    () => import('./weatherSkyScene') as Promise<SurfaceModule<SkyParams>>,
    [],
  )
  const status = useThreeSurface(canvasRef, load, params, { maxDpr: 2 })

  return (
    <div
      className="weather-sky"
      data-status={status}
      aria-hidden="true"
      style={{ '--weather-top': css(params.top), '--weather-bottom': css(params.bottom) } as CSSProperties}
    >
      <canvas ref={canvasRef} className="weather-sky__canvas" />
    </div>
  )
}

export default WeatherSky
