// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WeatherForecast } from './weatherApi'

const api = vi.hoisted(() => ({
  fetchThreeDayForecast: vi.fn(),
  reverseGeocodeLocation: vi.fn(),
  searchCityLocation: vi.fn(),
}))
vi.mock('./weatherApi', () => api)

const config = { weatherAutoLocationEnabled: false, weatherManualCity: '', weatherTemperatureUnit: 'celsius' } as const
const forecast: WeatherForecast = {
  current: null,
  days: [{ date: '2026-12-21', weatherCode: 1, condition: 'Clear', tempMax: 13, tempMin: 7 }],
}

describe('weather runtime', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.resetAllMocks()
    vi.useFakeTimers()
    localStorage.clear()
    api.reverseGeocodeLocation.mockResolvedValue(null)
    api.fetchThreeDayForecast.mockResolvedValue(forecast)
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('keeps device coordinates even when reverse lookup and local caching fail', async () => {
    const coords = { latitude: 30.2936, longitude: 120.1614 }
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (ok: PositionCallback) => ok({ coords } as GeolocationPosition) } })
    api.reverseGeocodeLocation.mockRejectedValue(new Error('offline'))
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
    const weather = await import('./weatherRuntime')
    weather.startWeatherRuntime({ ...config, weatherAutoLocationEnabled: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(api.fetchThreeDayForecast).toHaveBeenCalledWith(expect.objectContaining(coords), 'celsius', expect.any(AbortSignal))
    expect(weather.getWeatherSnapshot().status).toBe('ready')
  })

  it('keeps the last result on a failed refresh but never relabels it for another unit or city', async () => {
    const weather = await import('./weatherRuntime')
    weather.startWeatherRuntime(config)
    await vi.advanceTimersByTimeAsync(0)
    api.fetchThreeDayForecast.mockRejectedValue(new Error('offline'))
    weather.refreshWeatherRuntime()
    weather.refreshWeatherRuntime()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.fetchThreeDayForecast).toHaveBeenCalledTimes(2)
    expect(weather.getWeatherSnapshot()).toMatchObject({ status: 'error', data: { days: forecast.days } })
    expect(weather.getWeatherSnapshot({ ...config, weatherManualCity: 'Hangzhou' }).data).toBeNull()
    const fahrenheit = { ...config, weatherTemperatureUnit: 'fahrenheit' } as const
    expect(weather.getWeatherSnapshot(fahrenheit).data).toBeNull()
    weather.startWeatherRuntime(fahrenheit)
    await vi.advanceTimersByTimeAsync(0)
    expect(weather.getWeatherSnapshot()).toEqual({ status: 'error', data: null })
  })

  it('drops a late answer and loads the most recent preference only once', async () => {
    const weather = await import('./weatherRuntime')
    let resolve!: (data: WeatherForecast) => void
    api.fetchThreeDayForecast.mockReturnValueOnce(new Promise<WeatherForecast>(done => { resolve = done }))
    weather.startWeatherRuntime(config)
    await vi.advanceTimersByTimeAsync(0)
    weather.startWeatherRuntime({ ...config, weatherManualCity: 'Hangzhou' })
    weather.startWeatherRuntime({ ...config, weatherTemperatureUnit: 'fahrenheit' })
    weather.refreshWeatherRuntime()
    api.fetchThreeDayForecast.mockRejectedValueOnce(new Error('offline'))
    resolve(forecast)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.fetchThreeDayForecast).toHaveBeenCalledTimes(2)
    expect(api.fetchThreeDayForecast).toHaveBeenLastCalledWith(expect.anything(), 'fahrenheit', expect.any(AbortSignal))
    expect(weather.getWeatherSnapshot()).toEqual({ status: 'error', data: null })
  })

  it('resumes normal polling after three failed retries instead of immediately starting another batch', async () => {
    const weather = await import('./weatherRuntime')
    weather.startWeatherRuntime(config)
    await vi.advanceTimersByTimeAsync(0)
    api.fetchThreeDayForecast.mockRejectedValue(new Error('offline'))
    await vi.advanceTimersByTimeAsync(34 * 60_000)
    expect(api.fetchThreeDayForecast).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(29 * 60_000)
    expect(api.fetchThreeDayForecast).toHaveBeenCalledTimes(6)
  })

  it('clears the snapshot on denial without sending saved coordinates, then recovers on request', async () => {
    const coords = { latitude: 30.2936, longitude: 120.1614 }
    let code = 0
    const getCurrentPosition = vi.fn((ok: PositionCallback, fail: PositionErrorCallback) =>
      code ? fail({ code } as GeolocationPositionError) : ok({ coords } as GeolocationPosition))
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } })
    const weather = await import('./weatherRuntime')
    weather.startWeatherRuntime({ ...config, weatherAutoLocationEnabled: true })
    await vi.advanceTimersByTimeAsync(0)
    code = 3
    weather.refreshWeatherRuntime()
    await vi.advanceTimersByTimeAsync(0)
    expect(weather.getWeatherSnapshot()).toMatchObject({ status: 'error', data: { days: forecast.days } })
    code = 1
    weather.refreshWeatherRuntime()
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(weather.getWeatherSnapshot()).toEqual({ status: 'error', locationDenied: true, data: null })
    expect(api.fetchThreeDayForecast).toHaveBeenCalledTimes(1)
    expect(getCurrentPosition).toHaveBeenCalledTimes(3)
    code = 0
    weather.refreshWeatherRuntime()
    await vi.advanceTimersByTimeAsync(0)
    expect(weather.getWeatherSnapshot().status).toBe('ready')
    expect(weather.getWeatherSnapshot().locationDenied).toBeFalsy()
    expect(api.fetchThreeDayForecast).toHaveBeenCalledTimes(2)
  })

  it('aborts a pending forecast if access is revoked, then honors a manual city', async () => {
    const status = Object.assign(new EventTarget(), { state: 'granted' })
    const coords = { latitude: 30, longitude: 120 }
    vi.stubGlobal('navigator', {
      geolocation: { getCurrentPosition: (ok: PositionCallback) => ok({ coords } as GeolocationPosition) },
      permissions: { query: async () => status },
    })
    let finish!: (data: WeatherForecast) => void
    api.fetchThreeDayForecast.mockReturnValueOnce(new Promise<WeatherForecast>(done => { finish = done }))
    const weather = await import('./weatherRuntime')
    weather.startWeatherRuntime({ ...config, weatherAutoLocationEnabled: true })
    await vi.advanceTimersByTimeAsync(0)
    status.state = 'denied'
    status.dispatchEvent(new Event('change'))
    expect(api.fetchThreeDayForecast.mock.calls[0][2].aborted).toBe(true)
    finish(forecast)
    await vi.advanceTimersByTimeAsync(0)
    expect(weather.getWeatherSnapshot()).toEqual({ status: 'error', locationDenied: true, data: null })
    api.searchCityLocation.mockResolvedValue({ name: 'Shanghai', latitude: 31, longitude: 121 })
    weather.startWeatherRuntime({ ...config, weatherManualCity: 'Shanghai' })
    await vi.advanceTimersByTimeAsync(0)
    expect(weather.getWeatherSnapshot()).toMatchObject({ status: 'ready', data: { location: { name: 'Shanghai' } } })
  })

  it('can switch to a manual city before the permission prompt resolves', async () => {
    let late!: PositionCallback
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (ok: PositionCallback) => { late = ok } } })
    const weather = await import('./weatherRuntime')
    weather.startWeatherRuntime({ ...config, weatherAutoLocationEnabled: true })
    api.searchCityLocation.mockResolvedValue({ name: 'Shanghai', latitude: 31, longitude: 121 })
    weather.startWeatherRuntime({ ...config, weatherManualCity: 'Shanghai' })
    await vi.advanceTimersByTimeAsync(0)
    expect(weather.getWeatherSnapshot().data?.location.name).toBe('Shanghai')
    late({ coords: { latitude: 30, longitude: 120 } } as GeolocationPosition)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.reverseGeocodeLocation).not.toHaveBeenCalled()
    expect(api.fetchThreeDayForecast).toHaveBeenCalledTimes(1)
  })

  it('does not restart location requests when auto location was turned off in settings', async () => {
    const status = Object.assign(new EventTarget(), { state: 'granted' })
    const getCurrentPosition = vi.fn((ok: PositionCallback) => ok({ coords: { latitude: 30, longitude: 120 } } as GeolocationPosition))
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition }, permissions: { query: async () => status } })
    const weather = await import('./weatherRuntime')
    weather.startWeatherRuntime({ ...config, weatherAutoLocationEnabled: true })
    await vi.advanceTimersByTimeAsync(0)
    status.state = 'denied'
    status.dispatchEvent(new Event('change'))
    localStorage.setItem('workbench.weather.autoLocation', 'false')
    status.state = 'granted'
    status.dispatchEvent(new Event('change'))
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(getCurrentPosition).toHaveBeenCalledTimes(1)
  })
})
