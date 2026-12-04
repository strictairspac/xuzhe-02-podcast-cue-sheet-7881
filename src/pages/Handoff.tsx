import { useState } from 'react'
import { Link } from 'react-router-dom'
import { exportHandoff } from '../core/exports'
import { sheetProgress } from '../domain/publish'
import { meta, rowTime } from '../core/workspace'
import { useWorkspace, workspace } from '../store'
import { Button, StatusPill } from '../library'
import ResultPanel from '../components/ResultPanel'
import PublishSheetPanel from '../components/PublishSheetPanel'
import SectionHead from '../components/SectionHead'

export default function Handoff() {
  const { runs, role, handoffs, sheets } = useWorkspace()
  const [selected, setSelected] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const run = runs.find(row => row.id === selected) ?? runs[0]
  const signed = handoffs.find(handoff => handoff.runId === run?.id)
  const sheet = sheets.find(item => item.runId === run?.id)
  const delivered = sheet ? sheetProgress(sheet).delivered : false

  return <main>
    <SectionHead title={meta.modules[3]} hint="保留签发原件，按当前发布标题管理待确认章节；回执标题与时间都对上才确认，现版各章确认后才达到交付。" />
    {run ? <div className="work-grid">
      <div className="result-stack">
        <section className="panel"><h2>演算历史</h2><div className="run-list">{runs.map(row => <button key={row.id}
          className="run-choice" aria-pressed={run.id === row.id} onClick={() => { setSelected(row.id); setNote(''); setError('') }}>
          <strong>{row.scenario}</strong><small>{rowTime(row.at)} · {row.inputs.length} 条输入</small>
        </button>)}</div></section>
        <section className="panel">
          <div className="actions"><h2>交接凭证</h2><StatusPill tone={signed ? 'good' : 'neutral'}>{signed ? '已签发' : '待签发'}</StatusPill></div>
          {signed ? <p className="signed-note">{signed.note}<br /><small>{rowTime(signed.at)}</small></p> :
            <label className="field"><span>交接说明</span><textarea rows={3} disabled={role !== 'reviewer'} value={note} onChange={event => setNote(event.target.value)} /></label>}
          <div className="actions action-row">
            {!signed && <Button primary disabled={role !== 'reviewer' || !delivered}
              onClick={() => setError(workspace.sign(run.id, note))}>{meta.handoff}</Button>}
            <Button onClick={() => exportHandoff(run, signed)} disabled={!signed || role === 'reader'}>导出凭证</Button>
          </div>
          {!signed && !delivered && <p>发布单现版章节全部确认后才可以签发交付。</p>}
          {!signed && delivered && role !== 'reviewer' && <p>请切换到复核员签发。</p>}
          {error && <p className="feedback" role="alert">{error}</p>}
        </section>
      </div>
      <div className="result-stack">
        <PublishSheetPanel
          sheet={sheet}
          role={role}
          onCreate={() => setError(workspace.openSheet(run.id))}
          onRetitle={(chapterId, title) => workspace.retitle(run.id, chapterId, title)}
          onResend={() => workspace.resend(run.id)}
          onImport={text => workspace.importReceipts(run.id, text)}
        />
        <ResultPanel result={run.result} />
      </div>
    </div> : <section className="empty">暂无结果。<Link className="app-link" to="/workbench">前往{meta.modules[2]}</Link></section>}
  </main>
}
