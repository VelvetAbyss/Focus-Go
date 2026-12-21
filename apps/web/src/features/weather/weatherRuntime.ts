import {
  readWeatherAutoLocation,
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
  locationDenied?: boolean
  data: WeatherLoadResult | null
}

type WeatherSubscriber = (snapshot: WeatherSnapshot) => void

const subscribers = new Set<WeatherSubscriber>()
const emptySnapshot: WeatherSnapshot = { status: 'loading', data: null }
let snapshot = emptySnapshot
let currentConfig: WeatherConfig | null = null
let timerId: number | null = null
let inFlight: AbortController | null = null
let permission: PermissionStatus | undefined
let pendingReload = false
let retryAttempts = 0

function toStoredLocation(location: WeatherLocation): WeatherStoredLocation {
  return {
    name: location.name,
    latitude: location.latitude,
    longitude: location.longitude,
  }
}

function getCurrentPosition(signal: AbortSignal, timeoutMs = 7000): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) {
      reject(new Error('Geolocation not supported'))
      return
    }
    // A permission prompt can outlive the widget or a change to a manual city.
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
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

function denyLocation() {
  clearTimer()
  pendingReload = false
  inFlight?.abort()
  publish({ status: 'error', data: null, locationDenied: true })
}

// Settings may have changed while the dashboard was unmounted.
function canRefreshAutomatically() {
  if (!currentConfig?.weatherAutoLocationEnabled) return true
  try {
    return readWeatherAutoLocation()
  } catch {
    return subscribers.size > 0
  }
}

// Browsers without permission events still report denial via getCurrentPosition.
function permissionChanged() {
  if (!currentConfig?.weatherAutoLocationEnabled) return
  if (permission?.state !== 'granted') {
    denyLocation()
  } else if (snapshot.locationDenied && canRefreshAutomatically()) {
    if (inFlight) pendingReload = true
    else refreshWeatherRuntime()
  }
}

async function observePermission() {
  if (!navigator.permissions?.query || permission) return
  try {
    const status = await navigator.permissions.query({ name: 'geolocation' })
    if (permission) return
    permission = status
    status.addEventListener('change', permissionChanged)
    if (status.state === 'denied') permissionChanged()
  } catch {
    // Permission queries are optional. The position request is authoritative.
  }
}

async function resolveLocation(config: WeatherConfig, signal: AbortSignal): Promise<WeatherLocation> {
  if (config.weatherAutoLocationEnabled) {
    const position = await getCurrentPosition(signal)
    signal.throwIfAborted()
    const { latitude, longitude } = position.coords
    // Only coordinates from this request can be sent to weather services.
    const reverse = await reverseGeocodeLocation(latitude, longitude, signal).catch(() => null)
    return reverse ?? { name: 'Current location', latitude, longitude }
  }
  if (!config.weatherManualCity.trim()) return BEIJING_LOCATION
  const resolved = await searchCityLocation(config.weatherManualCity)
  if (resolved) return resolved
  throw new Error('Manual city not found')
}

function scheduleNext(delay = REFRESH_INTERVAL_MS) {
  clearTimer()
  timerId = window.setTimeout(() => {
    if (canRefreshAutomatically()) void loadAndSchedule()
  }, delay)
}

async function loadAndSchedule() {
  if (!currentConfig) return
  if (inFlight) return
  inFlight = new AbortController()
  const { signal } = inFlight
  const configAtStart = currentConfig

  publish({ status: 'loading', locationDenied: undefined })

  try {
    const location = await resolveLocation(configAtStart, signal)
    if (signal.aborted || currentConfig !== configAtStart) return
    const forecast = await fetchThreeDayForecast(location, configAtStart.weatherTemperatureUnit, signal)
    const { current, days } = forecast
    if (!days.length) throw new Error('Empty forecast')

    if (!signal.aborted && currentConfig === configAtStart) {
      try {
        if (location !== BEIJING_LOCATION) writeWeatherLastLocation(toStoredLocation(location))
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
  } catch (error) {
    if (!signal.aborted && currentConfig === configAtStart) {
      if (configAtStart.weatherAutoLocationEnabled && (error as GeolocationPositionError | null)?.code === 1) {
        denyLocation()
        return
      }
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
    inFlight = null
    if (pendingReload) {
      pendingReload = false
      void loadAndSchedule()
    }
  }
}

export function startWeatherRuntime(config: WeatherConfig) {
  if (currentConfig && sameConfig(currentConfig, config)) return

  currentConfig = { ...config }
  if (config.weatherAutoLocationEnabled) void observePermission()
  retryAttempts = 0
  clearTimer()

  if (inFlight) {
    inFlight.abort()
    publish({ ...emptySnapshot, locationDenied: undefined })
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
