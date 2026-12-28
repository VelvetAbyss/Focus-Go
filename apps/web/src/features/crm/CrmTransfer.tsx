import { useEffect, useRef, useState } from 'react'
import { Check, Download, FileSpreadsheet, Upload, X } from 'lucide-react'
import type { CrmMode } from '../../data/models/crm'
import { CSV_HEADERS, exportCustomers } from './crmModel'
import { CrmError, crmRepo, NamesakeError } from './crmRepo'

function download(content: string, filename: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
type Props = {
  mode: CrmMode
  today: string
  zh: boolean
  busy: boolean
  onClose: () => void
  onImport: (source: string, confirmedRows: number[]) => Promise<{ added: number; skipped: number }>
}

export default function CrmTransfer({ mode, today, zh, busy, onClose, onImport }: Props) {
  const t = (cn: string, en: string) => zh ? cn : en
  const input = useRef<HTMLInputElement>(null)
  const feedback = useRef<HTMLDivElement>(null)
  const choice = useRef<HTMLDivElement>(null)
  const exportFeedback = useRef<HTMLDivElement>(null)
  const exportButton = useRef<HTMLButtonElement>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState(false)
  const readId = useRef(0)
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const [namesakes, setNamesakes] = useState<number[]>([])
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const limit = t('单次最多导入 5,000 行、2 MB。', 'Import up to 5,000 rows and 2 MB at a time.')

  useEffect(() => {
    input.current?.focus()
    return () => { readId.current++ }
  }, [])
  useEffect(() => {
    const options = { block: 'nearest', behavior: 'instant' } as const
    if (message && document.activeElement === document.body) input.current?.focus({ preventScroll: true })
    if (error || message) feedback.current?.scrollIntoView(options)
    else if (file) choice.current?.scrollIntoView(options)
  }, [error, message, file])

  useEffect(() => {
    if (exportError) exportFeedback.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }, [exportError])

  const choose = async (next: File) => {
    const id = readId.current + 1
    readId.current = id
    // Retire the previous choice before validating or reading its replacement.
    setFile(null)
    setNamesakes([])
    setError('')
    setMessage('')
    setReading(false)
    if (next.size > 2_000_000) return setError(limit)
    setReading(true)
    try {
      const text = await next.text()
      if (id === readId.current) setFile({ name: next.name, text })
    } catch {
      if (id === readId.current) setError(t('无法读取文件，请重新选择。', 'Could not read the file. Choose another CSV.'))
    } finally {
      if (id === readId.current) setReading(false)
    }
  }
  const submit = async () => {
    if (busy || exporting || !file) return
    setError('')
    try {
      const { added, skipped } = await onImport(file.text, namesakes)
      setFile(null)
      setMessage(t(`已导入 ${added} 位客户，跳过 ${skipped} 条重复记录。`, `Imported ${added}; skipped ${skipped} duplicates.`))
    } catch (cause) {
      if (cause instanceof NamesakeError) {
        setNamesakes(cause.rows)
        const rows = cause.rows.slice(0, 5).join(', ') + (cause.rows.length > 5 ? '…' : '')
        setError(t(
          `有 ${cause.rows.length} 条同名个人记录缺少邮箱和电话（第 ${rows} 行）。尚未写入，确认是不同客户再导入。`,
          `Possible duplicates without an email or phone in CSV rows ${rows}. Nothing imported. Continue only if these are different people.`,
        ))
        return
      }
      setNamesakes([])
      const code = cause instanceof CrmError ? cause.code : ''
      const errors: Record<string, string> = {
        importTooLarge: limit,
        invalidCsv: t('CSV 格式不完整，请检查引号与分隔符。', 'Invalid CSV. Check quotes and separators.'),
        emptyCsv: t('CSV 里没有客户记录，请填写后再导入。', 'Add customer rows to the CSV before importing.'),
        csvHeaders: t('请使用模板列名，至少保留 mode、name 两列。', 'Use the template headers, including mode and name.'),
      }
      setError(code.startsWith('csvRow:')
        ? t(`CSV 第 ${code.slice(7)} 行无效，尚未导入任何客户。`, `Invalid CSV row ${code.slice(7)}. No customers were imported.`)
        : errors[code] ?? t('导入未完成，请重试。', 'Could not import. Please retry.'))
    }
  }

  const exportCsv = async () => {
    if (busy || exporting) return
    setExportError(false)
    setExporting(true)
    try {
      const rows = await crmRepo.customersForExport(mode)
      if (exportButton.current) download(exportCustomers(rows), `crm-${mode}-${today}.csv`)
    } catch {
      setExportError(true)
    } finally {
      setExporting(false)
    }
  }

  return <section className="crm-import fg-reveal" id="crm-transfer" aria-labelledby="crm-transfer-title"
    aria-busy={busy || reading || exporting} onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing && !busy) {
        event.stopPropagation()
        onClose()
      }
    }}>
    <div className="crm-section-head">
      <h2 id="crm-transfer-title">{t('客户数据', 'Customer data')}</h2>
      <button disabled={busy} onClick={onClose} aria-label={t('关闭导入导出', 'Close import/export')}><X size={16} /></button>
    </div>
    <div className="crm-transfer-grid">
      <div>
        <h3><Upload size={16} />{t('导入客户', 'Import customers')}</h3>
        <p>{t('按 CSV 的 mode 列导入企业或个人客户，自动跳过重复记录。', 'The mode column sets the customer type. Duplicate records are skipped.')}</p>
        <div className="crm-import-actions">
          <label className="crm-file-button fg-action" aria-busy={reading}>
            <FileSpreadsheet size={15} />{t('选择 CSV', 'Choose CSV')}
            <input ref={input} type="file" accept=".csv,text/csv" disabled={busy} onChange={e => {
              const chosen = e.target.files?.[0]
              e.target.value = ''
              if (chosen) void choose(chosen)
            }} />
          </label>
          <button onClick={() => download('\uFEFF' + CSV_HEADERS.join(',') + '\r\n', 'crm-template.csv')}>{t('下载 CSV 模板', 'Download CSV template')}</button>
        </div>
        {reading && <p role="status">{t('正在读取文件…', 'Reading file…')}</p>}
        {file && <div ref={choice} className="crm-import-choice fg-reveal">
          <span dir="auto">{file.name}</span>
          <button className="crm-primary fg-action" disabled={busy || exporting} aria-busy={busy} onClick={() => void submit()}>
            {namesakes.length ? t('仍然导入', 'Import anyway') : t('确认导入', 'Import customers')}
          </button>
        </div>}
        <div className="crm-feedback" ref={feedback} aria-live="polite">
          {error && <span className="crm-error fg-reveal" role="alert">{error}</span>}
          {message && <span className="fg-reveal" role="status"><Check className="fg-check" size={15} />{message}</span>}
        </div>
      </div>
      <div>
        <h3><Download size={16} />{mode === 'b2b' ? t('导出企业客户', 'Export companies') : t('导出个人客户', 'Export people')}</h3>
        <p>{t('导出此模式的全部客户及联系人，含归档，不受筛选影响。不含沟通记录、商机和笔记。', 'Includes contacts and archived customers, regardless of filters. Excludes conversations, opportunities and notes.')}</p>
        <button className="crm-export fg-action" ref={exportButton} disabled={busy || exporting} aria-busy={exporting} onClick={() => void exportCsv()}>
          {t('导出此模式客户', 'Export this mode')}
        </button>
        {exportError && <div ref={exportFeedback} className="crm-feedback"><span className="crm-error fg-reveal" role="alert">
          {t('无法导出客户数据，请重试。', 'Could not export customer data. Please retry.')}
        </span></div>}
      </div>
    </div>
  </section>
}
