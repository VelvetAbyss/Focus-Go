import { useState } from 'react'
import type { LocalSymbolicRecord } from '../../data/models/types'
import { SYNC_AUTH_REQUIRED } from '../../data/sync/auth'
import { useSymbolic, useSymbolicCopy } from './useSymbolic'
import { resolveSymbolicConflict, symbolicCloudEnabled, syncSymbolicNow } from './sync'
import { conflictGroups } from './conflictGroups'
import { TAROT_DECK } from '../tarot/deck'

export function SymbolicSyncStatus() {
  const { owner, sync, conflicts } = useSymbolic()
  const { text } = useSymbolicCopy()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [discard, setDiscard] = useState<LocalSymbolicRecord[] | null>(null)
  const groups = conflictGroups(conflicts)
  const labels = {
    local: owner === 'guest' ? text('访客档案 · 保存在此设备', 'Guest records · On this device')
      : symbolicCloudEnabled() ? text('记录保存在本机', 'Records saved here') : text('云同步已关闭 · 保存在此设备', 'Cloud sync off · On this device'),
    pending: text('已保存在本机 · 等待同步', 'Saved here · Waiting to sync'),
    syncing: text('正在同步…', 'Syncing…'),
    synced: text('已与账号同步', 'Synced with your account'),
    error: sync.message === 'cloud_storage_quota_exceeded' ? text('已保存在本机，云端空间不足。', 'Saved here. Cloud storage is full.')
      : sync.message === SYNC_AUTH_REQUIRED ? text('已保存在本机，请重新登录原账号。', 'Saved here. Sign in to the same account again.')
        : text('已保存在本机，联网后自动重试。', 'Saved here. Sync will retry when connected.'),
  }
  const resolve = async (group: LocalSymbolicRecord[], choice: 'local' | 'remote' | 'keep-both') => {
    setBusy(group[0].id)
    setError('')
    try {
      await resolveSymbolicConflict(owner, group[0].id, choice, group)
    } catch {
      setError(text('未能完成处理，请重新核对后再试。', 'Could not apply your choice. Review the current records and try again.'))
    } finally {
      setDiscard(null)
      setBusy('')
    }
  }
  return <div className="symbolic-sync">
    <p role="status">{groups.length && sync.status !== 'error'
      ? text('本机修改已保留，等待你确认。', 'Your changes are saved on this device for review.')
      : labels[sync.status]}</p>
    {sync.status === 'error' && <button type="button" className="symbolic-text-button" disabled={!!busy} onClick={async () => {
      setBusy('sync')
      try { await syncSymbolicNow(owner) } catch { /* Status is displayed above. */ } finally { setBusy('') }
    }}>{text('重试同步', 'Retry sync')}</button>}
    {groups.length > 0 && <details open>
      <summary>{text('待确认的记录', 'Records to review')} ({groups.length})</summary>
      {groups.map(group => {
        const row = group[0]
        const missing = row.conflict === null
        const confirm = missing && discard?.[0] === row
        const versions = group.filter(item => item.kind === 'profile-version')
        const settings = group.some(item => item.kind === 'settings')
        const kind = row.kind === 'birth-profile' ? text('出生档案', 'Birth profile')
          : row.kind === 'profile-version' ? text('档案历史版本', 'Profile history')
            : row.kind === 'tarot' ? text('塔罗记录', 'Tarot reading')
              : row.kind === 'tarot-session' ? text('抽牌进度', 'Card selection progress') : text('档案与页面设置', 'Profile and page settings')
        const name = (row.payload as { name?: string } | null)?.name
        return <div className="symbolic-conflict" key={row.id}>
          <strong>{kind}{name ? ' · ' + name : ''}</strong>
          {missing && <p>{row.deleted ? text('本机和云端均已删除这条记录。', 'This record was deleted on both sides.')
            : text('云端没有这条记录。确认前不会上传。', 'This record is missing from the cloud. It will stay here until you choose.')}</p>}
          {group.length > 1 && <p>{text('包含', 'Includes')}
            {versions.length > 0 && text(' ' + versions.length + ' 个历史版本', ' ' + versions.length + (versions.length === 1 ? ' saved version' : ' saved versions'))}
            {settings && text(' · 当前档案设置', ' · Profile selection')}</p>}
          {(!missing || !row.deleted) && <details>
            <summary>{missing ? text('查看本机内容', 'View local content') : text('比较两份内容', 'Compare both records')}</summary>
            <div className="symbolic-conflict-diff">
              <div>{!missing && <h4>{text('本机', 'This device')}</h4>}<ConflictPreview value={row.payload}/></div>
              {!missing && <div><h4>{text('云端', 'Cloud')}</h4><ConflictPreview value={row.conflict?.payload ?? null}/></div>}
              {versions.filter(v => (v.payload as {version?: string})?.version !== (row.payload as {version?: string})?.version)
                .map(v => <div key={v.id}><h4>{text('历史版本', 'Earlier version')}</h4><ConflictPreview value={v.payload}/></div>)}
            </div>
          </details>}
          {confirm && <p role="alert">{text('放弃后，本机的这份内容及所列历史版本将无法恢复。', 'Discarding removes this local copy and any listed history permanently.')}</p>}
          <div className="symbolic-profile-buttons">
            {confirm ? <>
              <button type="button" className="symbolic-button" disabled={!!busy} onClick={() => setDiscard(null)}>{text('取消', 'Cancel')}</button>
              <button type="button" className="symbolic-button" disabled={!!busy} onClick={() => void resolve(discard, 'remote')}>{text('确认放弃', 'Confirm discard')}</button>
            </> : missing && row.deleted
              ? <button type="button" className="symbolic-button" disabled={!!busy} onClick={() => void resolve(group, 'remote')}>{text('完成', 'Done')}</button>
              : <>
                <button type="button" className="symbolic-button symbolic-button--primary" disabled={!!busy} onClick={() => void resolve(group, 'local')}>
                  {row.kind === 'tarot-session' ? text('保留本机进度副本', 'Keep a copy of this progress')
                    : missing ? text('保留并上传', 'Keep and upload') : text('采用本机版本', 'Use this device')}
                </button>
                <button type="button" className="symbolic-button" disabled={!!busy} onClick={() => missing ? setDiscard(group) : void resolve(group, 'remote')}>
                  {missing ? text('放弃本机副本', 'Discard local copy') : text('采用云端版本', 'Use cloud version')}
                </button>
                {!missing && !row.deleted && !row.conflict?.deleted && (row.kind === 'birth-profile' || row.kind === 'tarot') &&
                  <button type="button" className="symbolic-button" disabled={!!busy} onClick={() => void resolve(group, 'keep-both')}>{text('两份都保留', 'Keep both')}</button>}
              </>}
          </div>
        </div>
      })}
    </details>}
    {error && <p role="alert" className="symbolic-error">{error}</p>}
  </div>
}

function ConflictPreview({value}:{value:unknown}) {
 const {text,zh}=useSymbolicCopy()
 if(!value||typeof value!=='object')return <p>{text('此版本中没有这条记录','Record absent from this version')}</p>
 const v=value as Record<string,unknown>
 const fields:Array<[string,string]>=[]
 for(const [key,label] of [['name',text('称呼','Name')],['date',text('出生日期','Birth date')],['time',text('时刻','Time')],['calendar',text('历法','Calendar')],['place',text('地点','Place')],['timeZone',text('时区','Time zone')],['latitude',text('纬度','Latitude')],['longitude',text('经度','Longitude')],['direction',text('顺逆参数','Direction rule')],['zi',text('换日参数','Day boundary')],['question',text('问题','Question')],['reflection',text('心得','Reflection')]]) {
  const raw = v[key]
  if (raw === undefined || raw === null || raw === '') continue
  let value = String(raw)
  if (key === 'calendar') value = raw === 'solar' ? text('公历', 'Gregorian') : v.leapMonth ? text('农历闰月', 'Lunar, leap month') : text('农历', 'Lunar')
  if (key === 'zi') value = raw === 2 ? text('子正 · 00:00 换日', 'Midnight · 00:00') : text('子初 · 23:00 换日', 'Early Zi · 23:00')
  if (key === 'direction') value = raw === 'male' ? text('男命规则', 'Traditional male rule') : text('女命规则', 'Traditional female rule')
  fields.push([label, value])
 }
 if(Array.isArray(v.selected))fields.push([text('抽牌进度','Selection progress'),text('已选 '+v.selected.length+' 张；本机进度会另存为副本，不覆盖云端顺序。',v.selected.length+' cards selected; local progress will be kept as a separate copy.')])
 if(v.context&&typeof v.context==='object'&&typeof (v.context as {question?:unknown}).question==='string'&&!v.question)fields.push([text('问题','Question'),(v.context as {question:string}).question])
 if(Array.isArray(v.cards))fields.push([text('牌面','Cards'),v.cards.map(c=>{const card=c as {id?:string;reversed?:boolean;revealed?:boolean};if(!card.revealed)return text('尚未翻开的牌','Unrevealed card');return (TAROT_DECK.find(d=>d.id===card.id)?.name[zh?0:1]??card.id??'')+(card.reversed?text('（逆位）',' (reversed)'):text('（正位）',' (upright)'))}).join(' · ')])
 if(v.reports&&typeof v.reports==='object'){
  const reports=v.reports as Record<string,{summary?:string}>
  const allRevealed=Array.isArray(v.cards)&&v.cards.length>0&&v.cards.every(card=>card&&typeof card==='object'&&card.revealed===true)
  if(reports[zh?'zh':'en']?.summary)fields.push([text('原始解读','Original reading'),allRevealed?reports[zh?'zh':'en'].summary!:text('全部翻开后可比较解读','Reveal every card to compare the reading')])
 }
 return <dl>{fields.map(([label,content])=><div key={label}><dt>{label}</dt><dd>{content}</dd></div>)}</dl>
}
