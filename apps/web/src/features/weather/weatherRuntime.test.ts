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
    expect(api.fetchThreeDayForecast).toHaveBeenCalledWith(expect.objectContaining(coords), 'celsius')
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
    expect(api.fetchThreeDayForecast).toHaveBeenLastCalledWith(expect.anything(), 'fahrenheit')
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
})
