import { useWidgetSummary } from '../dashboard/widgetPresentation'
import { WidgetLink } from '../symbolic/WidgetLink'
import { SymbolicWidget } from '../symbolic/SymbolicWidget'
import { useSymbolic, useSymbolicCopy, useSymbolicNow } from '../symbolic/useSymbolic'
import { dailyReadingId } from '../symbolic/storage'
import { localDateKey } from '../symbolic/time'
import { tarotById, cardName, cardMeaning } from './deck'
import { TarotArt } from './TarotArt'
import './tarot-widget.css'
export default function TarotWidget() { return <SymbolicWidget module="tarot"><TarotWidgetBody/></SymbolicWidget> }
function TarotWidgetBody() {
 const { data, ready, error } = useSymbolic(), { text, language } = useSymbolicCopy(), now = useSymbolicNow()
 const reading = data.readings.find(r => r.id === dailyReadingId(now, data.timeZone) && !r.archived)
 const entry = reading?.cards[0], card = entry ? tarotById.get(entry.id) : null
 const report = reading?.reports?.[language]
 const session = data.sessions.find(s => s.spread === 'daily' && !s.completedReadingId && s.timeZone === data.timeZone && s.dateKey === localDateKey(now, data.timeZone))
 useWidgetSummary({ value: entry?.revealed && card ? cardName(card, language) : text('等待抽取', 'Ready to draw'), detail: entry?.revealed && card ? report?.summary ?? cardMeaning(card, entry.reversed, language) : text('今天的牌，等你亲手选择', 'Today’s card is yours to choose') })

 return <div className="symbolic-widget__content tarot-widget-content">
  <span className="symbolic-widget__note">{localDateKey(now, data.timeZone)}</span>
  {!ready || error ? <p>{error ? text('记录暂时无法读取。','Records are unavailable.') : text('正在读取…','Loading…')}</p> : <>
   <div className="tarot-widget-reading">
    <div className="tarot-widget-copy">
     <h4>{entry?.revealed && card ? cardName(card, language) : text('今天我可以留意什么？','What can I pay attention to today?')}</h4>
     <p className="symbolic-widget__summary">{entry?.revealed && card ? report?.summary ?? cardMeaning(card, entry.reversed, language) : text('首次抽取后固定，当天不能重抽。','Your first draw is fixed for the day.')}</p>
    </div>
    {!entry?.revealed && <WidgetLink entry="art" className="tarot-widget-back" to="/tarot" aria-label={text('打开牌面','Open the card')}><TarotArt back/></WidgetLink>}
    {entry?.revealed && card && <div className="tarot-widget-card"><TarotArt card={card} reversed={entry.reversed}/></div>}
   </div>
   {entry?.revealed && report?.dos[0] && <p className="symbolic-widget__note tarot-widget-practice">{text('今日实践：','Try today: ')}{report.dos[0]}</p>}
   {!entry?.revealed && <WidgetLink className="symbolic-widget__draw" to="/tarot">{entry ? text('继续翻开今日牌','Reveal today’s card') : session ? text('继续选择今日牌','Continue your daily draw') : text('进入抽牌','Choose your card')}</WidgetLink>}
  </>}
  <div className="symbolic-widget__bottom">{entry?.revealed && <span>{entry.reversed ? text('逆位','Reversed') : text('正位','Upright')}</span>}<WidgetLink to="/tarot#history">{text('查看记录 →','View history →')}</WidgetLink></div>
 </div>
}
