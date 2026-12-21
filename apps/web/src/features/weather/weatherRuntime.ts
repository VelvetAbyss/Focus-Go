import {
  readWeatherLastLocation,
  type TemperatureUnit,
  type WeatherStoredLocation,
  writeWeatherLastLocation,
} from '../../shared/prefs/preferences'
import { fetchThreeDayForecast, reverseGeocodeLocation, searchCityLocation, type WeatherCurrent, type WeatherDay, type WeatherLocation } from './weatherApi'

const BEIJING_LOCATION: WeatherLocation = {
  name: 'Beijing, China',
  latitude: 39.9042,
  longitude: 116.4074,
}

const REFRESH_INTERVAL_MS = 30 * 60 * 1000
const RETRY_INTERVAL_MS = 60 * 1000
const MAX_RETRY_ATTEMPTS = 3

export type WeatherConfig = {
  weatherAutoLocationEnabled: boolean
  weatherManualCity: string
  weatherTemperatureUnit: TemperatureUnit
}

export type WeatherLoadResult = {
  location: WeatherLocation
  current: WeatherCurrent | null
  days: WeatherDay[]
}

export type WeatherStatus = 'loading' | 'ready' | 'error'

export type WeatherSnapshot = {
  status: WeatherStatus
  data: WeatherLoadResult | null
}

type WeatherSubscriber = (snapshot: WeatherSnapshot) => void

const subscribers = new Set<WeatherSubscriber>()
const emptySnapshot: WeatherSnapshot = { status: 'loading', data: null }
let snapshot = emptySnapshot
let currentConfig: WeatherConfig | null = null
let timerId: number | null = null
let inFlight = false
let pendingReload = false
let retryAttempts = 0

function toStoredLocation(location: WeatherLocation): WeatherStoredLocation {
  return {
    name: location.name,
    latitude: location.latitude,
    longitude: location.longitude,
  }
}

function fromStoredLocation(location: WeatherStoredLocation): WeatherLocation {
  return {
    name: location.name,
    latitude: location.latitude,
    longitude: location.longitude,
  }
}

function getCurrentPosition(timeoutMs = 7000): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('Geolocation not supported'))
      return
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: false,
      timeout: timeoutMs,
      maximumAge: 5 * 60 * 1000,
    })
  })
}

function publish(next: Partial<WeatherSnapshot>) {
  snapshot = { ...snapshot, ...next }
  subscribers.forEach((subscriber) => subscriber(snapshot))
}

function clearTimer() {
  if (timerId !== null) {
    window.clearTimeout(timerId)
    timerId = null
  }
}

function sameConfig(a: WeatherConfig, b: WeatherConfig) {
  return (
    a.weatherAutoLocationEnabled === b.weatherAutoLocationEnabled &&
    a.weatherManualCity === b.weatherManualCity &&
    a.weatherTemperatureUnit === b.weatherTemperatureUnit
  )
}

async function resolveLocation(config: WeatherConfig): Promise<WeatherLocation> {
  let last: WeatherStoredLocation | null = null
  try {
    last = readWeatherLastLocation()
  } catch {
    // A blocked local cache should not prevent an in-memory forecast.
  }
  const fallback = last ? fromStoredLocation(last) : BEIJING_LOCATION

  if (config.weatherAutoLocationEnabled) {
    try {
      const position = await getCurrentPosition()
      const latitude = position.coords.latitude
      const longitude = position.coords.longitude
      // A missing place name does not invalidate the device coordinates.
      const reverse = await reverseGeocodeLocation(latitude, longitude).catch(() => null)
      return reverse ?? { name: 'Current location', latitude, longitude }
    } catch {
      return fallback
    }
  }

  if (config.weatherManualCity.trim()) {
    const resolved = await searchCityLocation(config.weatherManualCity)
    if (resolved) return resolved
    throw new Error('Manual city not found')
  }

  return fallback
}

function scheduleNext(delay = REFRESH_INTERVAL_MS) {
  clearTimer()
  timerId = window.setTimeout(() => {
    void loadAndSchedule()
  }, delay)
}

async function loadAndSchedule() {
  if (!currentConfig) return
  if (inFlight) return
  inFlight = true
  const configAtStart = currentConfig

  publish({ status: 'loading' })

  try {
    const location = await resolveLocation(configAtStart)
    if (currentConfig !== configAtStart) return
    const forecast = await fetchThreeDayForecast(location, configAtStart.weatherTemperatureUnit)
    const { current, days } = forecast
    if (!days.length) throw new Error('Empty forecast')

    if (currentConfig === configAtStart) {
      try {
        writeWeatherLastLocation(toStoredLocation(location))
      } catch {
        // Storage may be full. The fetched weather is still usable.
      }
      publish({
        status: 'ready',
        data: { location, current, days },
      })
      retryAttempts = 0
      scheduleNext()
    }
  } catch {
    if (currentConfig === configAtStart) {
      publish({ status: 'error' })
      if (retryAttempts < MAX_RETRY_ATTEMPTS) {
        retryAttempts += 1
        scheduleNext(RETRY_INTERVAL_MS)
      } else {
        retryAttempts = 0
        scheduleNext()
      }
    }
  } finally {
    inFlight = false
    if (pendingReload) {
      pendingReload = false
      void loadAndSchedule()
    }
  }
}

export function startWeatherRuntime(config: WeatherConfig) {
  if (currentConfig && sameConfig(currentConfig, config)) return

  currentConfig = { ...config }
  retryAttempts = 0
  clearTimer()

  if (inFlight) {
    publish(emptySnapshot)
    pendingReload = true
    return
  }

  snapshot = emptySnapshot
  void loadAndSchedule()
}

export function refreshWeatherRuntime() {
  if (!currentConfig || inFlight) return
  retryAttempts = 0
  clearTimer()
  void loadAndSchedule()
}

export function subscribeWeatherRuntime(subscriber: WeatherSubscriber) {
  subscribers.add(subscriber)
  subscriber(snapshot)
  return () => {
    subscribers.delete(subscriber)
  }
}

export function getWeatherSnapshot(config?: WeatherConfig) {
  // A preference change renders before the deferred request starts.
  if (config && (!currentConfig || !sameConfig(config, currentConfig))) return emptySnapshot
  return snapshot
}
