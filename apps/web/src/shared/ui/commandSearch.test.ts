import { describe, expect, it } from 'vitest'
import { searchDocs, taskQuery, type SearchDoc } from './commandSearch'

const doc = (patch: Partial<SearchDoc> & Pick<SearchDoc, 'id' | 'title'>): SearchDoc => ({
  kind: 'task',
  body: '',
  updatedAt: 1,
  ...patch,
})

describe('searchDocs', () => {
  it('keeps literal note results even for task filter words',()=>{
    const note=doc({id:'note',title:'Open source',kind:'note'})
    expect(searchDocs([note],'open source')).toMatchObject([{id:'note'}])
    expect(searchDocs([note],'open waiting')).toEqual([])
  })
  it('filters Monday through Sunday in local time and excludes finished tasks',()=>{
    const filter=taskQuery('上周 未完成',new Date(2026,11,25))
    const accepts=(dueDate:string,status='todo')=>filter.accepts({dueDate,status} as NonNullable<SearchDoc['task']>)
    expect(accepts('2026-12-14')).toBe(true)
    expect(accepts('2026-12-20')).toBe(true)
    expect(accepts('2026-12-21')).toBe(false)
    expect(accepts('2026-12-17','done')).toBe(false)
    expect(taskQuery('danny 等待').text).toBe('danny')
  })
  it('ranks title-prefix over title-contains over body matches, open before closed', () => {
    const hits = searchDocs(
      [
        doc({ id: 'body', title: '整理房间', body: '顺便写周报的草稿' }),
        doc({ id: 'contains', title: '本周写周报' }),
        doc({ id: 'prefix-done', title: '写周报（上周）', closed: true }),
        doc({ id: 'prefix', title: '写周报' }),
      ],
      '写周报',
    )
    expect(hits.map((hit) => hit.id)).toEqual(['prefix', 'contains', 'prefix-done', 'body'])
    expect(hits[3].snippet).toBe('顺便写周报的草稿')
  })

  it('is case-insensitive, strips markdown from snippets and caps hits per kind', () => {
    const docs = Array.from({ length: 8 }, (_, index) =>
      doc({ id: `n${index}`, kind: 'note', title: `Note ${index}`, body: '## Weekly Review - ship it', updatedAt: index }),
    )
    const hits = searchDocs(docs, 'weekly', 5)
    expect(hits).toHaveLength(5)
    expect(hits[0].id).toBe('n7')
    expect(hits[0].snippet).toBe('Weekly Review ship it')
  })

  it('fills the visible slots after excluding Markdown-only matches', () => {
    const hidden = doc({ id: 'url', title: 'Link', body: '[Read](https://host/weekly)', updatedAt: 7 })
    const visible = doc({ id: 'text', title: 'Plan', body: 'A **weekly** review' })
    expect(searchDocs([hidden, visible], 'weekly', 1)).toMatchObject([{ id: 'text', snippet: 'A weekly review' }])
  })

  it('returns nothing for a blank query', () => {
    expect(searchDocs([doc({ id: 'a', title: 'a' })], '   ')).toEqual([])
  })

  it.each(['Ace 交期', '交期   ACE', '交期　Ace'])('matches all terms in one record for %s', query => {
    const docs = [
      doc({ id: 'other', title: 'Ace 报价' }),
      doc({ id: 'else', title: '本周交期' }),
      doc({ id: 'match', title: 'Ace 样品', body: '确认**交期**在周五' }),
    ]
    expect(searchDocs(docs, query)).toMatchObject([{ id: 'match', snippet: '确认交期在周五' }])
  })

  it('keeps exact title first and ranks open before closed within a tier', () => {
    const docs = [
      doc({ id: 'closed', title: '样品 Ace 下一步', closed: true }),
      doc({ id: 'title', title: '样品 Ace' }),
      doc({ id: 'exact', title: 'Ace 样品' }),
      doc({ id: 'body', title: '本周', body: '样品寄给 Ace' }),
    ]
    expect(searchDocs(docs, 'Ace 样品').map(item => item.id)).toEqual(['exact', 'title', 'body', 'closed'])
  })

  it('checks visible words before charging a slot, including multiple terms in the body', () => {
    const docs = [
      doc({ id: 'url', title: 'Ace', body: '[清单](https://host/delivery)' }),
      doc({ id: 'hidden', title: '周报', body: 'Ace 项目，见[链接](https://host/delivery)' }),
      doc({ id: 'visible', title: '周报', body: 'delivery for **Ace**' }),
    ]
    expect(searchDocs(docs, 'Ace delivery', 1)).toMatchObject([{ id: 'visible', snippet: 'delivery for Ace' }])
  })

  it('does not treat a missing word as optional or a single phrase as a sequence of characters', () => {
    const docs = [doc({ id: 'abc', title: 'A 样品 ce', body: '交期' })]
    expect(searchDocs(docs, 'Ace')).toEqual([])
    expect(searchDocs(docs, '样品 交期 退款')).toEqual([])
  })
})
