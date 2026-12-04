import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { createSheet, parseReceipts, reconcile, resendPending, retitleChapter } from '../domain/publish'
import { readState, writeState } from './storage'
import { createSnapshot } from './snapshots'
import { validateFields } from './validation'
import type { Item, Parameters, ReconcileReport, Role, State } from './types'

export function createWorkspace() {
  let current: State = readState() ?? { items: structuredClone(seedRecords), runs: [], handoffs: [], sheets: [], role: 'operator' }
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  function updateSheet(runId: string, mutate: (sheet: NonNullable<State['sheets'][number]>) => State['sheets'][number]) {
    const sheet = current.sheets.find(item => item.runId === runId)
    if (!sheet) return '这份发布单还没有建立，请先生成待确认章节。'
    return commit({ ...current, sheets: current.sheets.map(item => item.runId === runId ? mutate(item) : item) })
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) return commit({ ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] })
      return commit({ ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run = createSnapshot(items, parameters, scenario)
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      if (!current.runs.some(run => run.id === runId)) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },
    openSheet(runId: string) {
      if (current.role === 'reader') return '访客仅可查看发布单。'
      const run = current.runs.find(item => item.id === runId)
      if (!run) return '这份演算记录已经不存在。'
      if (current.sheets.some(sheet => sheet.runId === runId)) return ''
      return commit({ ...current, sheets: [createSheet(run), ...current.sheets] })
    },
    retitle(runId: string, chapterId: string, title: string) {
      if (current.role === 'reader') return '访客仅可查看发布单。'
      if (!title.trim()) return '发布标题不能为空。'
      return updateSheet(runId, sheet => retitleChapter(sheet, chapterId, title))
    },
    resend(runId: string) {
      if (current.role === 'reader') return '访客仅可查看发布单。'
      return updateSheet(runId, sheet => resendPending(sheet))
    },
    importReceipts(runId: string, text: string): { error: string; report?: ReconcileReport } {
      if (current.role === 'reader') return { error: '访客仅可查看发布单。' }
      const sheet = current.sheets.find(item => item.runId === runId)
      if (!sheet) return { error: '这份发布单还没有建立，请先生成待确认章节。' }
      const { receipts, errors } = parseReceipts(text)
      if (!receipts.length) return { error: errors[0] ?? '没有可导入的回执。' }
      const outcome = reconcile(sheet, receipts)
      const error = commit({ ...current, sheets: current.sheets.map(item => item.runId === runId ? outcome.sheet : item) })
      if (error) return { error }
      return { error: errors.join(' '), report: outcome.report }
    },
  }
}

export const workspace = createWorkspace()
