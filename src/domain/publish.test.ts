import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chaptersFromRun, createSheet, parseReceipts, reconcile, resendPending,
  retitleChapter, sheetProgress, pendingChapters,
} from './publish.js'
import type { Snapshot } from '../core/types.js'

const run = {
  id: 'run-1', at: new Date().toISOString(), scenario: '常规发布',
  parameters: { duration: 420, minimum: 45, tolerance: 5 },
  inputs: ['CU01'],
  result: {
    headline: '', summary: '', metrics: [],
    findings: [
      { id: 'CU01', title: '开场寒暄', detail: '', value: '0:28', tone: 'good' },
      { id: 'CU02', title: '桥下回声', detail: '', value: '1:34', tone: 'good' },
      { id: 'CU03', title: '老城区巷口', detail: '', value: '2:34', tone: 'warn' },
      { id: 'CU04', title: '返场提示', detail: '', value: '3:05', tone: 'good' },
    ],
    plot: { title: '', unit: 's', variant: 'bars', marks: [] },
  },
} as unknown as Snapshot

test('发布单从演算切点生成章节，保留片首与片尾', () => {
  const sheet = createSheet(run)
  assert.equal(sheet.chapters.length, 4)
  assert.deepEqual(sheet.chapters.map(c => c.time), ['0:00', '0:28', '1:34', '3:05'])
  assert.deepEqual(sheet.chapters.map(c => c.sourceTitle), ['开场', '开场寒暄', '桥下回声', '返场提示'])
  assert.ok(sheet.chapters.every(c => c.status === 'pending' && c.version === 1))
  assert.equal(sheet.batches[0].kind, 'initial')
})

test('标题和时间都对上才确认；只对一个不确认', () => {
  let sheet = createSheet(run)
  const ok = parseReceipts('RC1,开场,0:00,PB1\nRC2,错误标题,0:28,PB1\nRC3,桥下回声,9:59,PB1')
  assert.equal(ok.errors.length, 0)
  const r1 = reconcile(sheet, ok.receipts)
  sheet = r1.sheet
  assert.equal(sheet.chapters[0].status, 'confirmed')
  assert.equal(sheet.chapters[1].status, 'pending')
  assert.equal(r1.report.confirmedNow, 1)
  assert.equal(r1.report.invalid, 2)
  assert.equal(sheet.ledger.filter(e => !e.matched).length, 2)
})

test('改标题保留签发原件、版本+1、已确认章回到待确认，旧回执失效', () => {
  let sheet = createSheet(run)
  sheet = reconcile(sheet, parseReceipts('RC1,开场,0:00,PB1').receipts).sheet
  assert.equal(sheet.chapters[0].status, 'confirmed')
  sheet = retitleChapter(sheet, sheet.chapters[0].id, ' 新开场 ')
  const ch = sheet.chapters[0]
  assert.equal(ch.sourceTitle, '开场')
  assert.equal(ch.publishTitle, '新开场')
  assert.equal(ch.version, 2)
  assert.equal(ch.status, 'pending')
  const old = reconcile(sheet, parseReceipts('RC9,开场,0:00,PB1').receipts)
  assert.equal(old.sheet.chapters[0].status, 'pending')
  assert.equal(old.report.invalid, 1)
  const fresh = reconcile(sheet, parseReceipts('RC10,新开场,0:00,PB2').receipts)
  assert.equal(fresh.sheet.chapters[0].status, 'confirmed')
  assert.equal(fresh.sheet.chapters[0].version, 2)
})

test('同批旧回执仍能确认没改标题的章（乱序到达）', () => {
  let sheet = createSheet(run)
  sheet = retitleChapter(sheet, sheet.chapters[0].id, '新开场')
  const batch = sheet.batches[0].id
  // 后发的章先收到回执
  const later = reconcile(sheet, parseReceipts(`RC2,桥下回声,1:34,${batch}`).receipts)
  sheet = later.sheet
  assert.equal(sheet.chapters[2].status, 'confirmed')
  // 同批旧标题回执对改过的章无效，但未改的章照常确认
  const mixed = reconcile(sheet, parseReceipts(`RC1,开场,0:00,${batch}\nRC4,返场提示,3:05,${batch}`).receipts)
  sheet = mixed.sheet
  assert.equal(sheet.chapters[0].status, 'pending')
  assert.equal(sheet.chapters[3].status, 'confirmed')
  assert.equal(mixed.report.invalid, 1)
  assert.equal(mixed.report.confirmedNow, 1)
})

test('重复导入不重复确认且保持幂等', () => {
  let sheet = createSheet(run)
  const text = 'RC1,开场,0:00,PB1'
  sheet = reconcile(sheet, parseReceipts(text).receipts).sheet
  const again = reconcile(sheet, parseReceipts(text).receipts)
  assert.equal(again.report.skipped, 1)
  assert.equal(again.report.confirmedNow, 0)
  assert.equal(again.sheet.ledger.filter(e => e.receiptId === 'RC1').length, 1)
  assert.deepEqual(again.sheet.chapters, sheet.chapters)
})

test('待确认章补发产生新批次，只含待确认章', () => {
  let sheet = createSheet(run)
  sheet = reconcile(sheet, parseReceipts('RC1,开场,0:00,PB1').receipts).sheet
  const before = sheet.batches.length
  sheet = resendPending(sheet)
  assert.equal(sheet.batches.length, before + 1)
  assert.equal(sheet.batches[0].kind, 'resend')
  assert.deepEqual(sheet.batches[0].chapterIds, pendingChapters(sheet).map(c => c.id))
  assert.ok(!sheet.batches[0].chapterIds.includes('CH01'))
  // 没有待确认章时补发为空操作
  const fullyConfirmed = reconcile(sheet, parseReceipts(
    sheet.chapters.filter(c => c.status === 'pending').map((c, i) => `R${i},${c.publishTitle},${c.time}`).join('\n')
  ).receipts).sheet
  assert.equal(pendingChapters(fullyConfirmed).length, 0)
  const noPending = resendPending(fullyConfirmed)
  assert.equal(noPending.batches.length, fullyConfirmed.batches.length)
})

test('中断后可继续对账，现版各章都确认才算交付', () => {
  let sheet = createSheet(run)
  sheet = reconcile(sheet, parseReceipts('RC1,开场,0:00').receipts).sheet
  assert.equal(sheetProgress(sheet).delivered, false)
  sheet = reconcile(sheet, parseReceipts('RC2,开场寒暄,0:28').receipts).sheet
  sheet = reconcile(sheet, parseReceipts('RC3,桥下回声,1:34').receipts).sheet
  assert.equal(sheetProgress(sheet).delivered, false)
  sheet = reconcile(sheet, parseReceipts('RC4,返场提示,3:05').receipts).sheet
  const progress = sheetProgress(sheet)
  assert.equal(progress.confirmed, 4)
  assert.equal(progress.total, 4)
  assert.equal(progress.delivered, true)
})

test('JSON 与文本回执都能解析，坏行被拒绝', () => {
  const json = parseReceipts(JSON.stringify({ receipts: [{ receiptId: 'J1', title: '开场', time: '0:00' }] }))
  assert.equal(json.receipts[0].time, '0:00')
  const text = parseReceipts('RC1,开场,0:00,PB1\n\n坏行\nRC2,桥下回声,1:34,PB1')
  assert.equal(text.receipts.length, 2)
  assert.equal(text.errors.length, 1)
})