import { useWidgetSummary } from '../dashboard/widgetPresentation'
import { useMemo, useState } from 'react'
import { WidgetLink } from '../symbolic/WidgetLink'
import { SymbolicWidget, WidgetStatus } from '../symbolic/SymbolicWidget'
import { WidgetReport } from '../symbolic/ReportView'
import { useSymbolic, useSymbolicCopy, useSymbolicNow } from '../symbolic/useSymbolic'
import { localDateKey } from '../symbolic/time'
import { SIGNS } from './engine'
import { astrologyForecast } from './reports'
import { resolveAstrologySource, useAstrologySelection } from './useAstrologySelection'
export default function AstrologyWidget(){return <SymbolicWidget module="astrology"><AstrologyWidgetBody/></SymbolicWidget>}
function AstrologyWidgetBody(){
  const {owner,data,ready,error}=useSymbolic(),{text,language,zh}=useSymbolicCopy(),now=useSymbolicNow()
  const [choosing,setChoosing]=useState(false)
  const selection=useAstrologySelection(owner),source=resolveAstrologySource(selection,Boolean(data.profile))
  const date=localDateKey(now,data.timeZone)
  const input=source==='personal'?data.profile:selection.sign
  const report=useMemo(()=>{try{return input===null?null:astrologyForecast(input,date,'day',language,data.timeZone)}catch{return null}},[input,date,language,data.timeZone])
  useWidgetSummary({ value: source === 'personal' ? data.profile?.name || text('我的档案', 'My profile') : selection.sign !== null ? SIGNS[selection.sign][zh ? 0 : 1] : text('选择星座', 'Choose a sign'), detail: report?.summary ?? '' })

  if(!ready||error)return <WidgetStatus ready={ready} error={error} empty={false} module="astrology"/>
  if(source==='sign' && (input===null || choosing))return <div className="symbolic-widget__empty sign-picker">
    <p>{text('选择太阳星座，查看今天的解读。','Choose your Sun sign for today’s reading.')}</p>
    <div className="sign-picker-grid">{SIGNS.map((s,i)=><button key={s[1]} type="button" aria-pressed={selection.sign===i} aria-label={text('选择','Select ')+s[zh?0:1]} onClick={()=>{selection.setSelection({source:'sign',sign:i});setChoosing(false)}}>
      <span aria-hidden="true">{String.fromCodePoint(0x2648+i)}︎</span>{s[zh?0:1]}
    </button>)}</div>
  </div>
  if(input===null)return <div className="symbolic-widget__empty"><p>{source==='personal'?text('建立出生档案，查看个人今日运势。','Add birth details to see your personal daily reading.'):text('选择太阳星座，开始每日速览。','Choose a Sun sign to begin your daily overview.')}</p><WidgetLink to="/astrology">{source==='personal'?text('建立个人星盘 →','Create a personal chart →'):text('选择星座 →','Choose a sign →')}</WidgetLink></div>
  if(!report)return <div className="symbolic-widget__empty" role="alert"><p>{text('今日报告暂时无法计算，请到页面核对资料。','The daily report could not be calculated. Open the page to check your details.')}</p><WidgetLink to="/astrology">{text('查看 →','Open →')}</WidgetLink></div>
  return <div className="symbolic-widget__content"><span className="symbolic-widget__note">{source==='personal'?text('个人星盘 · ','Personal · ')+(data.profile?.name||text('我的档案','My profile')):text('十二星座 · ','Sun sign · ')+SIGNS[selection.sign!][zh?0:1]} · {date}</span><WidgetReport report={report}/><div className="symbolic-widget__bottom">{source==='sign'?<button type="button" className="symbolic-text-button" onClick={()=>setChoosing(true)}>{text('切换星座','Change sign')}</button>:<span>{data.timeZone}</span>}<WidgetLink to="/astrology">{text('今日详情 →','Today’s reading →')}</WidgetLink></div></div>
}
