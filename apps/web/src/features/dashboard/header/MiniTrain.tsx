import { useId } from 'react'
import type { TrainPalette } from './sceneSettings'

const light = {
  sunset: ['#cf8270', '#f9c882', '#9c4b4a', '#ffd590', '#f5ac69', '#fff1c8', '#472f32'],
  morning: ['#83b3be', '#ffe7b4', '#6c9895', '#f7e4bd', '#b3c29b', '#fffbd7', '#314649'],
  night: ['#303653', '#866585', '#403f68', '#9c88a1', '#786685', '#faf3c9', '#28283b'],
}

export default function MiniTrain({ palette }: { palette: TrainPalette }) {
  const sky = useId()
  const [top, bottom, ridge, cloud, bank, sun, iron] = light[palette]
  return <svg className="dash-cloudtrain__still" viewBox="0 0 440 120" preserveAspectRatio="none">
    <defs><linearGradient id={sky} x2="0" y2="1"><stop stopColor={top} /><stop offset="1" stopColor={bottom} /></linearGradient></defs>
    <rect width="440" height="120" fill={'url(#' + sky + ')'} />
    <circle cx="306" cy="33" r="19" fill={sun} />
    <path fill={cloud} d="M0 0q30 0 38 14t40 8q23-5 29 5t37 6q15-8 25 0t18 9l-38 36H0ZM440 18q-18-9-26 5t-21 9q-17-8-30 3t-26 10q-18-2-33 10l-18 33h154Z" />
    <path fill={ridge} d="M0 20l39 27 15-6 26 15 24-4 45 22 63-9 59 3 39-16 11 4 49-12 22 12 48-31v95H0Z" />
    <path fill={bank} d="M0 41q31-2 48 19 29-8 45 7 16-8 31 4t41 7q29-14 51 9l74-9q16-12 33-12 18-14 31-7t32 2q19-10 24-19t30-7v85H0Z" />
    <g stroke={iron} fill="none">
      <path strokeWidth="3" d="M0 77h440M40 49v71M133 49v71M307 49v71M400 49v71" />
      <path d="M-53 49Q-6 96 40 49 86 96 133 49 220 103 307 49 354 96 400 49 447 96 493 49" />
      {Array.from({ length: 22 }, (_, i) => <path key={i} d={'M' + (i * 8 + 136) + ' 76.5v-' + ((i - 10.5) ** 2 * .23 + 1)} />)}
    </g>
    <g fill={iron}>
      {[146, 184].map(x => <g key={x} transform={'translate(' + x + ' 0)'}>
        <rect y="61" width="35" height="11" rx="1" /><rect x="-1" y="59" width="37" height="2" rx="1" />
        {[3, 9, 15, 21, 27].map(i => <rect key={i} x={i} y="63" width="4" height="4" fill={sun} />)}
      </g>)}
      <path d="M222 65h16v7h-16zm20-7h-2v-2h19v2h-2v4h26q5 0 5 8v2h-46zm32 5v-6h-1v-4h8v4h-1v6zM146 71h144v2H146Z" />
      <path d="M246 59h7v6h-7zM285 61h3v3h-3Z" fill={sun} />
      {[151,176,189,214,225,235,248,259,269,279,285].map(x => <circle key={x} cx={x} cy="73" r={x > 245 && x < 280 ? 4 : 2.6} />)}
      <path d="M247 73h26" stroke={cloud} strokeWidth="1.2" />
    </g>
    <path fill={sun} opacity=".8" d="M277 51q4-9-6-10-3-7-13-4-6-11-15-7-13-10-24-3-15-8-29-5 12 3 18 8t24 6q8 8 19 6t15 4q10-2 11 5" />
    <path fill={cloud} d="M0 84q24-1 38 10 18-5 36 3 36-15 62 6 17-11 47-4 23-7 52 2 26-10 45 0 22-17 39-9 17-8 34 6 24-12 42-7 17-16 45-9v38H0Z" />
  </svg>
}
