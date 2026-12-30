import { type ReactNode, useId } from 'react'
import { RotateCcw } from 'lucide-react'
import { WorkspaceLightContext, useWorkspaceLight, type useDashboardLight } from './useDashboardLight'
import './dashboard-light.css'

// The shell owns the light across routes. The scene popover is only its editor.
export function WorkspaceLightProvider({ children }: { children: ReactNode }) {
  const light = useWorkspaceLight()
  return <WorkspaceLightContext.Provider value={light}>{children}</WorkspaceLightContext.Provider>
}

export function DashboardLightControls({ light, zh }: { light: ReturnType<typeof useDashboardLight>; zh: boolean }) {
  const id = useId()
  if (!light) return null
  const { value: { angle, strength }, change, reset } = light
  const direction = angle === 0 ? (zh ? '正上方' : 'Overhead')
    : (angle < 0 ? (zh ? '左 ' : 'Left ') : (zh ? '右 ' : 'Right ')) + Math.abs(angle) + '°'
  const intensity = strength ? strength + '%' : (zh ? '关闭' : 'Off')
  return (
    <details className="dash-scene-section dashboard-light-controls">
      <summary>{zh ? '工作区光影' : 'Workspace lighting'}</summary>
      <div className="dash-scene-slider" data-centered="true">
        <span><label htmlFor={id + '-angle'}>{zh ? '来光方向' : 'Direction'}</label><output htmlFor={id + '-angle'}>{direction}</output></span>
        <input id={id + '-angle'} type="range" min={-75} max={75} value={angle} aria-valuetext={direction}
          onChange={e => change({ angle: e.target.valueAsNumber })} />
      </div>
      <div className="dash-scene-slider">
        <span><label htmlFor={id + '-strength'}>{zh ? '光照强度' : 'Intensity'}</label><output htmlFor={id + '-strength'}>{intensity}</output></span>
        <input id={id + '-strength'} type="range" min={0} max={135} value={strength} aria-valuetext={intensity}
          onChange={e => change({ strength: e.target.valueAsNumber })} />
      </div>
      <div className="dash-scene-footer">
        <span>{zh ? '浅色和深色分别保存在此设备' : 'Saved per theme on this device'}</span>
        <button type="button" onClick={reset}>
          <RotateCcw size={12} aria-hidden="true" />{zh ? '重置光影' : 'Reset lighting'}
        </button>
      </div>
    </details>
  )
}
