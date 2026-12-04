import { useEffect, useRef, useState } from 'react'
import type { PublishSheet, ReconcileReport, Role } from '../core/types'
import { pendingChapters, sheetProgress } from '../domain/publish'
import { exportPendingChapters, exportSheetBackup } from '../core/exports'
import { rowTime } from '../core/workspace'
import { Button, StatusPill } from '../library'

type Props = {
  sheet?: PublishSheet
  role: Role
  onCreate: () => void
  onRetitle: (chapterId: string, title: string) => string
  onResend: () => string
  onImport: (text: string) => { error: string; report?: ReconcileReport }
}

const outcomeTone = { confirmed: 'good', pending: 'warn', skipped: 'neutral', invalid: 'warn' } as const
const outcomeLabel = { confirmed: '确认', pending: '待确认', skipped: '跳过', invalid: '不符' } as const

export default function PublishSheetPanel({ sheet, role, onCreate, onRetitle, onResend, onImport }: Props) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [receiptText, setReceiptText] = useState('')
  const [report, setReport] = useState<ReconcileReport>()
  const [error, setError] = useState('')
  const readonly = role === 'reader'

  useEffect(() => {
    setReport(undefined)
    setError('')
    setReceiptText('')
    setDraft({})
  }, [sheet?.runId])

  if (!sheet) {
    return <section className="panel">
      <div className="actions"><h2>发布单</h2><StatusPill tone="neutral">未建立</StatusPill></div>
      <p>从当前演算的章节切点生成发布单，按当前发布标题导出待确认章节，等待外站分批回执。</p>
      <Button primary disabled={readonly} onClick={onCreate}>生成待确认章节</Button>
      {readonly && <p>访客仅可查看发布单。</p>}
    </section>
  }

  const progress = sheetProgress(sheet)
  const pending = pendingChapters(sheet)
  const latestBatch = sheet.batches[0]

  function handleImport(text: string) {
    if (!text.trim()) { setError('请先粘贴或选择回执内容。'); return }
    const result = onImport(text)
    setError(result.error)
    setReport(result.report)
    if (result.report) setReceiptText('')
  }

  async function readFile(file: File | undefined) {
    if (!file) return
    handleImport(await file.text())
    if (fileInput.current) fileInput.current.value = ''
  }

  function saveTitle(chapterId: string, currentTitle: string) {
    const value = (draft[chapterId] ?? currentTitle).trim()
    if (value && value !== currentTitle) setError(onRetitle(chapterId, value))
    setDraft({ ...draft, [chapterId]: currentTitle })
  }

  return <section className="panel sheet-panel">
    <div className="actions">
      <h2>发布单</h2>
      <StatusPill tone={progress.delivered ? 'good' : 'warn'}>{progress.delivered ? '已交付' : `对账中 ${progress.confirmed}/${progress.total}`}</StatusPill>
    </div>
    <p className="sheet-meta">建立于 {rowTime(sheet.createdAt)} · 最近批次 {latestBatch?.id}（{latestBatch?.kind === 'initial' ? '首发' : '补发'} · {rowTime(latestBatch?.at ?? sheet.createdAt)}）</p>

    <div className="table-scroll">
      <table aria-label="发布章节对账">
        <thead><tr><th scope="col">章节</th><th scope="col">签发原件</th><th scope="col">当前发布标题</th><th scope="col">起点</th><th scope="col">版本</th><th scope="col">状态</th>{!readonly && <th scope="col">改标题</th>}</tr></thead>
        <tbody>{sheet.chapters.map(chapter => {
          const changed = chapter.publishTitle !== chapter.sourceTitle
          return <tr key={chapter.id}>
            <th scope="row">{chapter.id}</th>
            <td className="muted">{chapter.sourceTitle}{changed && <small> · 原件保留</small>}</td>
            <td>{readonly ? chapter.publishTitle :
              <input aria-label={chapter.id + ' 发布标题'} value={draft[chapter.id] ?? chapter.publishTitle}
                onChange={event => setDraft({ ...draft, [chapter.id]: event.target.value })}
                onKeyDown={event => { if (event.key === 'Enter') saveTitle(chapter.id, chapter.publishTitle) }} />}
              {changed && <small> v{chapter.version}</small>}</td>
            <td>{chapter.time}</td>
            <td>v{chapter.version}</td>
            <td><StatusPill tone={chapter.status === 'confirmed' ? 'good' : 'warn'}>
              {chapter.status === 'confirmed' ? '已确认' : '待确认'}{chapter.confirmedAt && ' · ' + rowTime(chapter.confirmedAt)}
            </StatusPill></td>
            {!readonly && <td><Button className="small-button" disabled={chapter.status === 'confirmed'}
              onClick={() => saveTitle(chapter.id, chapter.publishTitle)}>保存标题</Button></td>}
          </tr>
        })}</tbody>
      </table>
    </div>
    <p className="sheet-rule">改标题后章节版本号 +1 并回到待确认，旧回执不再有效；同批其他未改章节的回执仍可确认。签发原件始终保留在“签发原件”列。</p>

    <div className="actions action-row">
      <Button primary disabled={readonly || !pending.length} onClick={() => setError(onResend())}>补发待确认章节（{pending.length}）</Button>
      <Button disabled={!pending.length || readonly} onClick={() => exportPendingChapters(sheet)}>导出待确认章节</Button>
      <Button disabled={readonly} onClick={() => exportSheetBackup(sheet)}>导出对账台账</Button>
    </div>

    <div className="receipt-box">
      <h3>导入回执对账</h3>
      <p>每行一条：回执号,标题,起点时间(分:秒),批次号。标题与时间都对得上当前版本才确认；重复导入不重复确认，中断后可凭台账继续对账。</p>
      <textarea rows={4} value={receiptText} placeholder={'RC001,开场,0:00,' + (latestBatch?.id ?? '')} disabled={readonly}
        onChange={event => setReceiptText(event.target.value)}
        onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') handleImport(receiptText) }} />
      <div className="actions action-row">
        <Button primary disabled={readonly} onClick={() => handleImport(receiptText)}>导入并对账</Button>
        <Button disabled={readonly} onClick={() => fileInput.current?.click()}>选择回执文件</Button>
        <input ref={fileInput} type="file" accept=".csv,.txt,.json,text/csv,text/plain,application/json" hidden onChange={event => readFile(event.target.files?.[0])} />
      </div>
    </div>

    {error && <p className="feedback" role="alert">{error}</p>}
    {report && <div className="reconcile-report">
      <h3>本次对账结果</h3>
      <p>共 {report.total} 条：新确认 {report.confirmedNow} · 待确认 {report.pending} · 跳过 {report.skipped} · 不符 {report.invalid}{progress.delivered ? ' · 现版各章均已确认，达到交付条件' : ''}</p>
      <ul className="ledger-list">{report.rows.map((row, index) => <li key={index}>
        <StatusPill tone={outcomeTone[row.outcome]}>{outcomeLabel[row.outcome]}</StatusPill>
        <span><strong>{row.receiptId}</strong> · {row.title} · {row.time}<br /><small>{row.detail}</small></span>
      </li>)}</ul>
    </div>}

    <div className="ledger-box">
      <h3>回执台账（{sheet.ledger.length}）</h3>
      {sheet.ledger.length ? <ul className="ledger-list">{sheet.ledger.map(entry => <li key={entry.receiptId}>
        <StatusPill tone={entry.matched ? 'good' : 'warn'}>{entry.matched ? '匹配' : '不符'}</StatusPill>
        <span><strong>{entry.receiptId}</strong>{entry.batchId && ' · ' + entry.batchId} · {entry.title} · {entry.time}<br /><small>{entry.reason} · {rowTime(entry.at)}</small></span>
      </li>)}</ul> : <p className="muted">还没有导入过回执。</p>}
    </div>
  </section>
}