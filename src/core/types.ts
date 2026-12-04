export type InputValue = string | number
export type Field = { key: string; label: string; type: 'number' | 'text' | 'select'; unit?: string; min?: number; max?: number; step?: number; options?: string[] }
export type Item = { id: string; name: string; group: string; values: Record<string, InputValue>; note: string }
export type Scenario = { name: string; description: string; values: Record<string, InputValue> }
export type Tone = 'good' | 'warn' | 'neutral'
export type Finding = { id: string; title: string; detail: string; value: string; tone: Tone }
export type Metric = { label: string; value: string; detail: string }
export type Mark = { label: string; value: number; limit?: number; group?: string }
export type Plot = { title: string; unit: string; marks: Mark[]; variant: 'bars' | 'line' | 'range' | 'matrix' | 'stack' }
export type Result = { headline: string; summary: string; metrics: Metric[]; findings: Finding[]; plot: Plot }
export type Parameters = Record<string, InputValue>

export type Role = 'operator' | 'reviewer' | 'reader'
export type Snapshot = { id: string; at: string; scenario: string; parameters: Parameters; inputs: string[]; result: Result }
export type Handoff = { runId: string; at: string; note: string }

export type ChapterStatus = 'pending' | 'confirmed'
export type PublishChapter = {
  id: string
  sourceTitle: string
  publishTitle: string
  at: number
  time: string
  version: number
  status: ChapterStatus
  confirmedAt: string
}
export type PublishBatch = {
  id: string
  at: string
  kind: 'initial' | 'resend'
  chapterIds: string[]
  receiptCount: number
}
export type ReceiptLedgerEntry = {
  receiptId: string
  batchId: string
  chapterId: string
  title: string
  time: string
  at: string
  matched: boolean
  reason: string
}
export type PublishSheet = {
  runId: string
  createdAt: string
  chapters: PublishChapter[]
  batches: PublishBatch[]
  ledger: ReceiptLedgerEntry[]
}
export type ReconcileReport = {
  total: number
  confirmedNow: number
  pending: number
  skipped: number
  invalid: number
  rows: { receiptId: string; title: string; time: string; outcome: 'confirmed' | 'pending' | 'skipped' | 'invalid'; detail: string }[]
}
export type State = {
  items: Item[]
  runs: Snapshot[]
  handoffs: Handoff[]
  sheets: PublishSheet[]
  role: Role
}
