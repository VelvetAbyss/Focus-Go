import type { WorldClockItem } from '../../../shared/prefs/preferences'
import { subsolarPoint, sunElevation } from './solar'
type Paint = CanvasRenderingContext2D
type Point = [number, number]
const TAU = 2 * Math.PI,
  { sin, cos } = Math
const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v))

// Identify a city by its location, not the zone shared by many distant cities.
const landmarks = [
  [31.23, 121.47],
  [51.51, -0.13],
  [40.71, -74.01],
  [34.05, -118.24],
  [49.25, -123.12],
]
export function skylineId({ latitude, longitude }: Pick<WorldClockItem, 'latitude' | 'longitude'>) {
  const index = landmarks.findIndex(([a, b]) => Math.hypot(latitude - a, longitude - b) < 0.36)
  return index >= 0 ? index : 5 + Math.abs(Math.floor(latitude * 31 + longitude * 137))
}
function dot(c: Paint, x: number, y: number, r: number, color: string | CanvasGradient) {
  c.beginPath()
  c.arc(x, y, r, 0, TAU)
  c.fillStyle = color
  c.fill()
}
function stroke(c: Paint, paths: Point[], color: string, width = 1) {
  c.beginPath()
  for (const [x, y] of paths) c.lineTo(x, y)
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}
function poly(c: Paint, ps: Point[], color: string) {
  c.beginPath()
  for (const [x, y] of ps) c.lineTo(x, y)
  c.closePath()
  c.fillStyle = color
  c.fill()
}
function rect(c: Paint, x: number, y: number, w: number, h: number, f: string | CanvasGradient) {
  c.fillStyle = f
  c.fillRect(x, y, w, h)
}
const palettes: [number, string, string, string, string, string][] = [
  [0, '0b1832', '39436d', '6a7290', '253355', '0f1d39'],
  [4.7, '182449', '494975', '9b819b', '293855', '102240'],
  [6, '554c78', 'd28378', 'ffc17d', '6d4961', '342a46'],
  [7.5, '6495ae', 'f3c29e', 'ffdea1', '917667', '544353'],
  [10, '588bab', 'a8c8cb', 'f5eacb', '507586', '284858'],
  [15, '4a89ab', 'b6d0d6', 'f6eac7', '477385', '294558'],
  [17.5, '73688b', 'ef9271', 'ffd394', '965568', '4e354c'],
  [18.8, '323458', 'a3617d', 'ff9765', '52395c', '281f3d'],
  [20.5, '101b3b', '3b4a77', '726792', '263457', '101832'],
  [24, '0b1832', '39436d', '6a7290', '253355', '0f1d39'],
]
function colorAt(hr: number) {
  const k = palettes.findIndex((p) => p[0] > hr),
    a = palettes[k - 1],
    b = palettes[k],
    t = (hr - a[0]) / (b[0] - a[0])
  return (a.slice(1) as string[]).map(
    (hex, i) =>
      'rgb(' +
      [0, 2, 4]
        .map((j) =>
          Math.round(
            parseInt(hex.slice(j, j + 2), 16) * (1 - t) + parseInt(String(b[i + 1]).slice(j, j + 2), 16) * t,
          ),
        )
        .join(',') +
      ')',
  )
}
function skyline(
  c: Paint,
  id: number,
  w: number,
  h: number,
  day: number,
  land: string,
  ink: string,
  level: number,
) {
  c.save()
  c.translate(0, h)
  c.scale(w / 360, level / 142)
  let seed = 1448 + id * 3825
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const fill = (x: number, y: number, w: number, h: number, col = ink) => rect(c, x, y, w, h, col)
  const tower = (x: number, w: number, y: number, color = ink, light = true) => {
    fill(x, -y, w, y + 0.8, color)
    if (!light) return
    for (let a = x + 3; a < x + w - 1; a += 4)
      for (let b = -y + 5; b < -2; b += 5) {
        const r = rand()
        if (r > 0.56 + day * 0.41) fill(a, b, 1.7, 1.8, r > 0.895 ? '#ffe49e' : '#ebaf689e')
        else if (r < 0.12) fill(a, b, 1.5, 2, '#fff7d026')
      }
  }
  if (id === 4 || id === 3) {
    poly(
      c,
      [
        [0, 0],
        [0, -59],
        [31, -67],
        [68, -98],
        [82, -89],
        [94, -105],
        [135, -66],
        [196, -99],
        [273, -58],
        [295, -88],
        [343, -69],
        [360, -70],
        [360, 0],
      ],
      land,
    )
    if (id === 4)
      poly(
        c,
        [
          [50, -83],
          [68, -98],
          [82, -89],
          [94, -105],
          [111, -89],
          [94, -94],
          [80, -83],
          [66, -90],
        ],
        '#fff9e796',
      )
  }
  for (let i = 0; i < 2; i++)
    for (let x = -6; x < 360; ) {
      const d = 7 + 14 * rand(),
        y = (10 + rand() * (id === 1 ? 25 : 47)) * (1.08 - i * 0.25)
      c.globalAlpha = i ? 0.82 : 0.32
      tower(x, d, y, land, false)
      if (rand() > 0.5) tower(x + d * 0.27, d * 0.42, y + 6, land, false)
      x += d - 1
    }
  c.globalAlpha = 1
  if (id === 0) {
    poly(
      c,
      [
        [187, 0],
        [190, -73],
        [206, -112],
        [206, 0],
      ],
      land,
    )
    fill(199, -93, 4, 9, '#ffffff6b')
    tower(220, 24, 89, land, false)
    tower(224, 16, 102, land, false)
    fill(230, -114, 2, 14, land)
    c.beginPath()
    c.moveTo(250, 0)
    c.lineTo(256, -125)
    c.lineTo(272, -129)
    c.quadraticCurveTo(288, -58, 280, 0)
    c.fillStyle = ink
    c.fill()
    for (let i = 0; i < 19; i++) fill(258, -121 + 5 * i, 12 + i * 0.4, 1, '#fff7df3c')
    for (let i = -1; i <= 1; i++)
      stroke(
        c,
        [
          [123 + i * 23, 0],
          [123 + i * 6, -34],
          [123 + i * 2, -82],
          [123, -132],
        ],
        ink,
        3.3,
      )
    stroke(
      c,
      [
        [123, -83],
        [123, -147],
      ],
      ink,
      1.6,
    )
    dot(c, 123, -35, 13, ink)
    dot(c, 123, -88, 9, ink)
    dot(c, 123, -122, 3.2, ink)
    for (const y of [35, 88]) {
      const r = y === 35 ? 11 : 7
      dot(c, 123, -y, r, '#cb6f58')
      fill(123 - r, -y - 1, 2 * r, 2, '#ffcd87')
    }
    fill(116, -67, 14, 3)
  } else if (id === 1) {
    c.strokeStyle = ink
    c.lineWidth = 2
    c.beginPath()
    c.arc(235, -53, 47, 0, TAU)
    c.stroke()
    for (let i = 0; i < 24; i++) {
      const x = 235 + cos((i * TAU) / 24) * 47,
        y = -53 + sin((i * TAU) / 24) * 47
      stroke(
        c,
        [
          [235, -53],
          [x, y],
        ],
        land,
        0.65,
      )
      dot(c, x, y, 2.5, ink)
    }
    stroke(
      c,
      [
        [213, 0],
        [235, -53],
        [255, 0],
      ],
      ink,
      4,
    )
    tower(91, 22, 91)
    fill(88, -105, 28, 25)
    fill(89, -78, 26, 4)
    poly(
      c,
      [
        [87, -106],
        [96, -119],
        [102, -143],
        [108, -119],
        [117, -106],
      ],
      ink,
    )
    dot(c, 102, -93, 9, '#ffe2a3')
    stroke(
      c,
      [
        [102, -99],
        [102, -93],
        [107, -89],
      ],
      ink,
      1.6,
    )
    for (let i = 0; i < 7; i++) {
      const x = 24 + i * 20
      tower(x, 18, 32)
      fill(x + 2, -43, 2, 12)
      poly(
        c,
        [
          [x, -32],
          [x + 9, -43],
          [x + 18, -32],
        ],
        ink,
      )
    }
    tower(43, 20, 64)
    for (const k of [43, 52, 61]) fill(k, -72, 2, 10)
  } else if (id === 2) {
    tower(157, 38, 78)
    tower(162, 28, 94)
    tower(166, 20, 109)
    tower(170, 12, 117)
    fill(174, -128, 4, 16)
    fill(175, -146, 1.5, 24)
    for (let k = 0; k < 5; k++) fill(163 + 5 * k, -90, 1.45, 86, '#fcf0cb24')
    tower(234, 22, 81)
    for (let i = 0; i < 5; i++) dot(c, 245, -78 - i * 5, 11 - i * 1.55, ink)
    fill(244, -124, 1.9, 31)
    tower(71, 30, 58)
    tower(75, 22, 72)
    tower(82, 9, 79)
  }
  if (id >= 3) {
    for (let i = 0; i < 8; i++) tower(79 + i * 27, 21, 45 + rand() * 52)
    if (id === 3) {
      tower(127, 28, 123)
      tower(133, 16, 133)
      fill(140, -144, 2, 12)
      for (const base of [29, 336]) {
        stroke(
          c,
          [
            [base, 0],
            [base + 7, -85],
          ],
          ink,
          4,
        )
        for (let k = 0; k < 9; k++) {
          const a = k * 0.72
          stroke(
            c,
            [
              [base + 7, -85],
              [base + 7 + cos(a) * 15, -90 + sin(a) * 11],
              [base + 7 + cos(a) * 23, -85 + sin(a) * 15],
            ],
            ink,
            3,
          )
        }
      }
    } else if (id === 4) {
      tower(220, 10, 102)
      dot(c, 225, -102, 13, ink)
      fill(212, -105, 26, 4, land)
      fill(224, -128, 2, 17)
      for (let i = 0; i < 5; i++)
        poly(
          c,
          [
            [33 + 18 * i, -13],
            [49 + 18 * i, -61 + i * 4],
            [51 + 18 * i, -13],
          ],
          '#f4ebd1',
        )
    }
  }
  for (let x = -2; x < 360; ) {
    const d = 9 + 16 * rand(),
      y = 6 + rand() * (id === 1 ? 11 : id === 0 ? 24 : 44)
    if (id !== 1 && rand() > 0.7) tower(x + 4, d - 8, y + 6)
    tower(x, d, y)
    x += d - 0.7
  }
  if (id === 2) {
    for (const x of [45, 289]) {
      fill(x, -68, 7, 68)
      fill(x + 13, -68, 7, 68)
      fill(x, -65, 18, 6)
      fill(x, -44, 18, 6)
    }
    c.beginPath()
    c.moveTo(-5, -21)
    c.lineTo(55, -67)
    c.quadraticCurveTo(175, 11, 299, -67)
    c.lineTo(365, -14)
    c.lineWidth = 2
    c.strokeStyle = ink
    c.stroke()
    for (let x = 55; x < 299; x += 7) {
      const p = (x - 55) / 244
      fill(x, -67 + 156 * p * (1 - p), 1, 53 - 156 * p * (1 - p))
    }
    fill(0, -14, 360, 5)
  }
  fill(0, -3, 360, 5)
  c.restore()
}

export function paintCity(el: HTMLCanvasElement, item: WorldClockItem, at: Date) {
  const c = el.getContext('2d')
  const ww = el.clientWidth,
    hh = el.clientHeight,
    dpr = Math.min(window.devicePixelRatio || 1, 2)
  if (!c || !hh || !ww) return
  const width = Math.round(ww * dpr),
    height = Math.round(hh * dpr)
  if (el.width !== width || el.height !== height) {
    el.width = width
    el.height = height
  }
  c.setTransform(dpr, 0, 0, dpr, 0, 0)
  const i = skylineId(item)
  const elevation = sunElevation(at, item.latitude, item.longitude)
  const angle = ((item.longitude - subsolarPoint(at).longitude + 540) % 360) - 180
  const solar = elevation >= 0
  const day = clamp((elevation + 8) / 17)
  const hr = angle < 0 ? clamp(6 + elevation / 5, 0, 10) : clamp(18 - elevation / 5, 15, 23.999)
  const [a, b, d, land, ink] = colorAt(hr),
    shore = hh * 0.864
  const l = 0,
    sw = ww
  const bg = c.createLinearGradient(0, 0, 0, shore)
  bg.addColorStop(0, a)
  bg.addColorStop(0.62, b)
  bg.addColorStop(1, d)
  rect(c, 0, 0, ww, hh, bg)
  let seed = 14305 + i * 93
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let j = 0; j < 59; j++) {
    const x = rnd() * ww,
      y = rnd() * hh * 0.71
    c.globalAlpha = (0.23 + 0.65 * rnd()) * (1 - day)
    dot(c, x, y, 0.4 + rnd() * 0.7, '#fffbee')
    if (j % 10 === 4)
      stroke(
        c,
        [
          [x, y - 2.9],
          [x, y + 2.9],
        ],
        '#fff7d9',
        0.9,
      )
  }
  c.globalAlpha = 1

  const arc = (p: number): Point => [sw * (0.07 + 0.86 * p), hh * (0.737 - 0.316 * sin(Math.PI * p))]
  const t = solar ? clamp(0.5 + angle / 190) : clamp(0.5 + (((angle + 360) % 360) - 180) / 190)
  const [x, y] = arc(t),
    r = Math.min(18, hh * 0.056, ww * 0.069)
  c.setLineDash([2, 4])
  stroke(
    c,
    Array.from({ length: 80 }, (_, v) => arc(v / 79)),
    '#fff9e571',
    1,
  )
  c.setLineDash([])
  const halo = c.createRadialGradient(x, y, r * 0.7, x, y, r * 4)
  halo.addColorStop(0, solar ? '#ffe8a169' : '#fff9e82d')
  halo.addColorStop(1, '#fde7b400')
  dot(c, x, y, r * 4, halo)
  const appear = clamp(Math.abs(elevation) / 5, 0.12, 1)
  c.globalAlpha = appear
  dot(c, x, y, r, solar ? '#fff4bf' : '#fff8dc')
  if (!solar) {
    c.fillStyle = 'rgba(165,178,198,.3)'
    for (let k = 0; k < 6; k++)
      dot(c, x - r * 0.55 + rnd() * r, y - r * 0.62 + rnd() * r, r * (0.05 + rnd() * 0.14), '#abb3b347')
  }
  c.globalAlpha = 1
  if (day > 0.05) {
    c.globalAlpha = day * 0.73
    for (let k = 0; k < 4; k++) {
      const x = l + sw * ((hr / 13 + k * 0.039 + 0.33) % 1),
        y = hh * (0.44 - 0.027 * k),
        a = 2 + (k % 3)
      stroke(
        c,
        [
          [x - 1.7 * a, y - 2],
          [x, y + 1],
          [x + a, y - 1],
          [x + 2 * a, y - 1],
        ],
        ink,
        1.2,
      )
    }
    c.globalAlpha = 1
  }

  skyline(c, i, ww, shore, day, land, ink, Math.min(hh * 0.35, ww * 0.6))
  const sea = c.createLinearGradient(0, shore, 0, hh)
  sea.addColorStop(0, land)
  sea.addColorStop(1, ink)
  rect(c, 0, shore + 0.5, ww, hh - shore, sea)
  for (let j = 0; j < 160; j++) {
    const u = rnd(),
      v = rnd(),
      px = ww * u
    c.globalAlpha = 0.15 + 0.45 * rnd()
    rect(c, px, shore + v * (hh - shore), 2 + 9 * rnd(), 0.4 + rnd(), j % 3 ? ink : b)
    if (j < 47) {
      const light = x + (rnd() - 0.5) * (r * 0.6 + v * r * 3)
      c.globalAlpha = 0.16 + 0.51 * rnd()
      rect(c, light, shore + v * (hh - shore), rnd() * r + 1, 1, solar ? '#ffdc97' : '#e3d6c9')
    }
  }
  c.globalAlpha = 1

  const shade = c.createLinearGradient(0, 0, 0, hh * 0.58)
  shade.addColorStop(0, '#0a1a385c')
  shade.addColorStop(1, '#0a1a3800')
  rect(c, 0, 0, ww, hh * 0.58, shade)
}
