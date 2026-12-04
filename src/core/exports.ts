import type { Handoff, PublishSheet, Snapshot } from './types'
import { pendingChapters } from '../domain/publish'
import { meta } from './workspace'

function download(filename: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const anchor = Object.assign(document.createElement('a'), { href: url, download: filename })
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function exportHandoff(run: Snapshot, handoff?: Handoff) {
  const text = JSON.stringify({ workspace: meta.title, run, handoff: handoff ?? null }, null, 2)
  download(meta.slug + '-' + run.id.slice(0, 8) + '.json', text, 'application/json;charset=utf-8')
}

function csvCell(value: string | number) {
  return '"' + String(value).replaceAll('"', '""') + '"'
}

/** 导出待确认章节：只含当前仍待确认的章，附当前发布标题、版本与发送批次。 */
export function exportPendingChapters(sheet: PublishSheet) {
  const batchId = sheet.batches[0]?.id ?? ''
  const rows = [
    ['章节编号', '发布标题', '起点时间', '版本', '发送批次'].map(csvCell).join(','),
    ...pendingChapters(sheet).map(chapter => [
      chapter.id, chapter.publishTitle, chapter.time, 'v' + chapter.version, batchId,
    ].map(csvCell).join(',')),
  ]
  download(meta.slug + '-pending-' + sheet.runId.slice(0, 8) + '.csv', '﻿' + rows.join('\r\n'), 'text/csv;charset=utf-8')
}

/** 发布单台账备份：含章节版本、批次与回执台账，用于中断后恢复对账。 */
export function exportSheetBackup(sheet: PublishSheet) {
  const text = JSON.stringify({ workspace: meta.title, kind: 'publish-sheet', sheet }, null, 2)
  download(meta.slug + '-sheet-' + sheet.runId.slice(0, 8) + '.json', text, 'application/json;charset=utf-8')
}
