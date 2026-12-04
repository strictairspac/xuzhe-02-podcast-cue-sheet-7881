import type { PublishBatch, PublishChapter, PublishSheet, ReceiptLedgerEntry, ReconcileReport, Snapshot } from '../core/types'

export type ReceiptInput = { receiptId?: string; title?: string; time?: string; batchId?: string }
export type ParsedReceipt = { receiptId: string; batchId: string; title: string; time: string }

export function formatTime(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function parseTime(value: string): number | undefined {
  const match = /^(\d{1,3}):(\d{1,2})$/.exec(value.trim())
  if (!match) return
  const minutes = Number(match[1])
  const seconds = Number(match[2])
  if (seconds > 59) return
  return minutes * 60 + seconds
}

/** 章节起点来自演算结果的切点；首章固定 0 点，末章为完整片尾段。 */
export function chaptersFromRun(run: Snapshot): PublishChapter[] {
  const duration = Number(run.parameters.duration)
  const cuts = run.result.findings
    .filter(finding => finding.tone === 'good')
    .map(finding => ({ title: finding.title, at: parseTime(finding.value) ?? 0 }))
    .sort((left, right) => left.at - right.at)
  const points = [{ title: '开场', at: 0 }, ...cuts, { title: '片尾完整段', at: duration }]
  return points.slice(0, -1).map((point, index) => ({
    id: 'CH' + String(index + 1).padStart(2, '0'),
    sourceTitle: point.title,
    publishTitle: point.title,
    at: point.at,
    time: formatTime(point.at),
    version: 1,
    status: 'pending',
    confirmedAt: '',
  }))
}

export function createSheet(run: Snapshot): PublishSheet {
  const chapters = chaptersFromRun(run)
  const batch: PublishBatch = {
    id: 'PB' + Date.now().toString(36).toUpperCase(),
    at: new Date().toISOString(),
    kind: 'initial',
    chapterIds: chapters.map(chapter => chapter.id),
    receiptCount: 0,
  }
  return { runId: run.id, createdAt: new Date().toISOString(), chapters, batches: [batch], ledger: [] }
}

export function sheetProgress(sheet: PublishSheet) {
  const confirmed = sheet.chapters.filter(chapter => chapter.status === 'confirmed').length
  return { confirmed, total: sheet.chapters.length, delivered: sheet.chapters.length > 0 && confirmed === sheet.chapters.length }
}

export function pendingChapters(sheet: PublishSheet) {
  return sheet.chapters.filter(chapter => chapter.status === 'pending')
}

/** 改发布标题：签发原件保留在 sourceTitle，当前版本号 +1，确认状态回退为待确认。 */
export function retitleChapter(sheet: PublishSheet, chapterId: string, title: string): PublishSheet {
  const nextTitle = title.trim()
  if (!nextTitle) return sheet
  return {
    ...sheet,
    chapters: sheet.chapters.map(chapter => chapter.id === chapterId && chapter.publishTitle !== nextTitle ? {
      ...chapter,
      publishTitle: nextTitle,
      version: chapter.version + 1,
      status: 'pending',
      confirmedAt: '',
    } : chapter),
  }
}

/** 待确认章节补发，生成新批次；重试不产生重复确认。 */
export function resendPending(sheet: PublishSheet): PublishSheet {
  const ids = pendingChapters(sheet).map(chapter => chapter.id)
  if (!ids.length) return sheet
  const batch: PublishBatch = {
    id: 'PB' + Date.now().toString(36).toUpperCase(),
    at: new Date().toISOString(),
    kind: 'resend',
    chapterIds: ids,
    receiptCount: 0,
  }
  return { ...sheet, batches: [batch, ...sheet.batches] }
}

export function parseReceipts(text: string): { receipts: ParsedReceipt[]; errors: string[] } {
  const receipts: ParsedReceipt[] = []
  const errors: string[] = []
  const trimmed = text.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const data = JSON.parse(trimmed)
      const rows: ReceiptInput[] = Array.isArray(data) ? data : Array.isArray(data.receipts) ? data.receipts : []
      rows.forEach((row, index) => {
        if (!row.receiptId || !row.title || parseTime(String(row.time ?? '')) === undefined) {
          errors.push(`第 ${index + 1} 条回执字段无效，需要 receiptId、title 和分:秒格式的 time。`)
          return
        }
        receipts.push({ receiptId: row.receiptId, batchId: row.batchId ?? '', title: row.title, time: formatTime(parseTime(String(row.time)) as number) })
      })
      if (!rows.length) errors.push('JSON 中没有找到回执数组。')
      return { receipts, errors }
    } catch {
      errors.push('回执文件不是有效的 JSON，也无法按文本解析。')
      return { receipts, errors }
    }
  }
  const rows = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  rows.forEach((line, index) => {
    const cells = line.split(/[,\t]/).map(cell => cell.trim())
    const [receiptId, title, time, batchId] = cells
    if (cells.length < 3 || !receiptId || !title || parseTime(time ?? '') === undefined) {
      errors.push(`第 ${index + 1} 行格式无效，需要“回执号,标题,起点时间(分:秒),批次号”。`)
      return
    }
    receipts.push({ receiptId, batchId: batchId || '', title, time: formatTime(parseTime(time as string) as number) })
  })
  return { receipts, errors }
}

/**
 * 回执对账：标题与起点时间都对得上当前版本才确认。
 * 改标题后旧回执只留在台账，同批旧回执仍可确认未改过的章；重复导入幂等。
 */
export function reconcile(sheet: PublishSheet, parsed: ParsedReceipt[]): { sheet: PublishSheet; report: ReconcileReport } {
  const chapters = sheet.chapters.map(chapter => ({ ...chapter }))
  const ledger = [...sheet.ledger]
  const seen = new Set(ledger.map(entry => entry.receiptId))
  const batches = sheet.batches.map(batch => ({ ...batch }))
  const report: ReconcileReport = { total: parsed.length, confirmedNow: 0, pending: 0, skipped: 0, invalid: 0, rows: [] }

  for (const receipt of parsed) {
    let entry: ReceiptLedgerEntry
    if (seen.has(receipt.receiptId)) {
      report.skipped += 1
      report.rows.push({ receiptId: receipt.receiptId, title: receipt.title, time: receipt.time, outcome: 'skipped', detail: '回执已处理过，重复导入不重复确认。' })
      continue
    }
    // 标题与起点时间都对得上当前版本才算同一张章，先按双键精确匹配。
    const exact = chapters.find(item => item.time === receipt.time && item.publishTitle === receipt.title)
    const sameTime = chapters.filter(item => item.time === receipt.time)
    const sameTitle = chapters.filter(item => item.publishTitle === receipt.title)
    if (exact) {
      if (exact.status === 'confirmed') {
        report.skipped += 1
        entry = { ...receipt, chapterId: exact.id, at: new Date().toISOString(), matched: true, reason: '该章当前版本已确认，回执仅登记。' }
        report.rows.push({ receiptId: receipt.receiptId, title: receipt.title, time: receipt.time, outcome: 'skipped', detail: entry.reason })
      } else {
        exact.status = 'confirmed'
        exact.confirmedAt = new Date().toISOString()
        report.confirmedNow += 1
        entry = { ...receipt, chapterId: exact.id, at: exact.confirmedAt, matched: true, reason: '标题与时间均匹配，确认当前版本。' }
        report.rows.push({ receiptId: receipt.receiptId, title: receipt.title, time: receipt.time, outcome: 'confirmed', detail: entry.reason })
      }
    } else if (sameTime.length) {
      // 时间对得上但标题对不上：改过标题的章只认当前版本回执。
      report.invalid += 1
      entry = { ...receipt, chapterId: sameTime[0].id, at: new Date().toISOString(), matched: false, reason: `标题对不上当前版本（现版：${sameTime.map(item => item.publishTitle).join(' / ')}），旧回执不能确认改过标题的章。` }
      report.rows.push({ receiptId: receipt.receiptId, title: receipt.title, time: receipt.time, outcome: 'invalid', detail: entry.reason })
    } else if (sameTitle.length) {
      report.invalid += 1
      entry = { ...receipt, chapterId: sameTitle[0].id, at: new Date().toISOString(), matched: false, reason: `标题对得上但起点时间应为 ${sameTitle.map(item => item.time).join(' / ')}。` }
      report.rows.push({ receiptId: receipt.receiptId, title: receipt.title, time: receipt.time, outcome: 'invalid', detail: entry.reason })
    } else {
      report.invalid += 1
      entry = { ...receipt, chapterId: '', at: new Date().toISOString(), matched: false, reason: '标题与起点时间都对不上当前发布单。' }
      report.rows.push({ receiptId: receipt.receiptId, title: receipt.title, time: receipt.time, outcome: 'invalid', detail: entry.reason })
    }
    seen.add(receipt.receiptId)
    ledger.unshift(entry)
    if (receipt.batchId) {
      const batch = batches.find(item => item.id === receipt.batchId)
      if (batch) batch.receiptCount += 1
    }
  }

  report.pending = chapters.filter(chapter => chapter.status === 'pending').length
  return { sheet: { ...sheet, chapters, ledger, batches }, report }
}
