import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { endpoint } from './api'
import { useResource, useSession } from './session'
import { AuditTable, Badge, Card, dateTime, Empty, ErrorBox, Icon, label, Load, PageHead, Pager } from './ui'

const verdicts = [['PASS', 'PASS'], ['FAIL', 'FAIL'], ['REVIEW_REQUIRED', 'Review required']]
const filterNames = ['callId', 'agentId', 'verdict', 'severity', 'from', 'to']
function timeBoundary(value, end = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const time = Date.parse(value + 'T00:00:00.000Z')
  if (!Number.isFinite(time)) return undefined
  return new Date(time + (end ? 86400000 : 0)).toISOString()
}

function VerdictOptions() {
  return verdicts.map(([value, text]) => <option key={value} value={value}>{text}</option>)
}

export function Explorer({ review = false }) {
  const [search, setSearch] = useSearchParams()
  const filters = Object.fromEntries(filterNames.map(name => [name, search.get(name) ?? '']))
  const queue = search.get('state') === 'reviewed' ? 'reviewed' : 'open'
  const after = search.get('after') ?? ''
  const trail = (search.get('trail') ?? '').split(',').filter(value => /^\d+$/.test(value))
  const resource = useResource(endpoint('/audits', {
    ...filters, after, limit: 15, from: timeBoundary(filters.from), to: timeBoundary(filters.to, true),
    verdict: review ? 'REVIEW_REQUIRED' : filters.verdict,
    reviewed: review ? queue === 'reviewed' : undefined,
  }))
  const agents = useResource(endpoint('/overview', { days: 7 }))
  const agentOptions = Array.from(new Set([...(agents.data?.agents ?? []).map(item => item.agentId), filters.agentId].filter(Boolean)))
  function changePage(next) {
    const params = new URLSearchParams(search)
    const nextTrail = next ? [...trail, ...(after ? [after] : [])] : trail.slice(0, -1)
    const cursor = next ?? trail.at(-1)
    if (cursor) params.set('after', cursor)
    else params.delete('after')
    if (nextTrail.length) params.set('trail', nextTrail.slice(-20).join(','))
    else params.delete('trail')
    setSearch(params)
  }
  function apply(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const params = new URLSearchParams()
    for (const [name, value] of form.entries()) if (value.trim()) params.set(name, value.trim())
    if (review && queue === 'reviewed') params.set('state', 'reviewed')
    setSearch(params)
  }
  return <>
    <PageHead title={review ? 'Review queue' : 'Call explorer'}
      description={review ? 'Investigate uncertain audits and track reviewer decisions.' :
        'Search voice interactions and inspect the evidence behind audit results.'}
      actions={<button className="button" onClick={resource.reload}><Icon name="refresh" size={17} /> Refresh</button>} />
    {review && <div className="tabs" aria-label="Review queue views">
      <button aria-pressed={queue === 'open'} onClick={() => setSearch({})}>Awaiting review</button>
      <button aria-pressed={queue === 'reviewed'} onClick={() => setSearch({ state: 'reviewed' })}>Reviewed</button>
    </div>}
    <Card title="Filters" className="filters-card">
      <form key={JSON.stringify([filters, queue])} onSubmit={apply} className="filters">
        <label>Call ID<input name="callId" placeholder="Starts with…" defaultValue={filters.callId} maxLength={128} /></label>
        <label>Agent<select name="agentId" aria-label="Agent" defaultValue={filters.agentId}><option value="">All agents</option>
          {agentOptions.map(value => <option key={value}>{value}</option>)}</select></label>
        {!review && <label>Verdict<select name="verdict" aria-label="Verdict" defaultValue={filters.verdict}>
          <option value="">All verdicts</option><VerdictOptions />
        </select></label>}
        <label>Severity<select name="severity" aria-label="Severity" defaultValue={filters.severity}>
          <option value="">Any severity</option><option value="critical">Critical</option>
          <option value="high">High</option><option value="review">Review</option>
        </select></label>
        <label>From (UTC)<input name="from" type="date" defaultValue={filters.from} /></label>
        <label>Through (UTC)<input name="to" type="date" defaultValue={filters.to} /></label>
        <div className="form-actions"><button className="button primary">Apply filters</button>
          <button type="button" className="button" onClick={() => setSearch(review && queue === 'reviewed' ? { state: 'reviewed' } : {})}>Clear</button></div>
      </form>
    </Card>
    <Card title={review ? (queue === 'open' ? 'Awaiting review' : 'Reviewed audits') : 'Audit records'}>
      <Load resource={resource}>{({ items, nextCursor }) => <>
        <AuditTable items={items} review={review} />
        <Pager previous={after ? () => changePage() : null} following={nextCursor ? () => changePage(nextCursor) : null} />
      </>}</Load>
    </Card>
  </>
}

const verdictNotes = {
  PASS: 'The engine found sufficient evidence for the applicable checks and confirmed no violation.',
  FAIL: 'The engine confirmed at least one policy violation. Reviewer decisions appear separately below.',
  REVIEW_REQUIRED: 'The available evidence was insufficient to establish a conclusive pass.',
}
const findingsDescription = item => item.evidence.map(record => `#${record.seq} ${label(record.type)}`).join(', ')

function ReviewPanel({ data, reload }) {
  const { api, canReview } = useSession()
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  async function submit(event) {
    event.preventDefault()
    const form = event.currentTarget
    const { outcome, reason } = Object.fromEntries(new FormData(form))
    if (!reason.trim()) return
    setSaving(true)
    setError(null)
    try {
      await api(endpoint(`/audits/${data.id}/reviews`), { method: 'POST', body: { outcome, reason } })
      form.reset()
      setSaved(true)
      reload()
    } catch (failure) { setError(failure) }
    finally { setSaving(false) }
  }
  return <Card title="Review decisions">
    <p className="card-note">Review decisions are recorded separately from the original engine verdict.</p>
    {canReview && <form className="stack review-form" onSubmit={submit}>
      <label>Decision<select name="outcome" aria-label="Decision" defaultValue="REVIEW_REQUIRED"><VerdictOptions /></select></label>
      <label>Explanation<textarea name="reason" required maxLength={1000} rows={3} placeholder="Explain the decision using the available evidence." /></label>
      {error && <ErrorBox error={error} />}
      {saved && <p role="status" className="status-text">Decision recorded.</p>}
      <button className="button primary" disabled={saving}>{saving ? 'Saving…' : 'Record decision'}</button>
    </form>}
    {data.reviews.length ? <ol className="reviews">
      {data.reviews.map(decision => <li key={decision.id}>
        <div className="row-between"><Badge value={decision.outcome} /><time>{dateTime(decision.createdAt)} UTC</time></div>
        <p>{decision.reason}</p><span className="muted small">{decision.reviewerId}</span>
      </li>)}
    </ol> : <Empty>No reviewer decisions yet.</Empty>}
    {data.reviewsTruncated && <p className="card-note">Showing the 20 most recent decisions.</p>}
  </Card>
}

function AuditContent({ data, reload }) {
  const [selected, setSelected] = useState(null)
  const verification = data.timeline.filter(event => event.trusted &&
    ['IDENTITY_VERIFIED', 'VERIFICATION_REVOKED'].includes(event.type)).at(-1)
  return <>
    <PageHead title="Audit details" description={data.callId}
      actions={<Link className="button" to="/calls">Call explorer <Icon name="arrow" size={15} /></Link>} />
    <Card className="audit-intro">
      <div className="row-between"><div><h2>Original verdict</h2><p>{verdictNotes[data.verdict]}</p></div>
        <Badge value={data.verdict} /></div>
      <dl className="metadata">
        <div><dt>Agent</dt><dd>{data.agentId}</dd></div>
        <div><dt>Policy version</dt><dd className="mono">{data.policyVersion}</dd></div>
        <div><dt>Engine version</dt><dd className="mono">{data.engineVersion}</dd></div>
        <div><dt>Audited (UTC)</dt><dd>{dateTime(data.auditedAt)}</dd></div>
        <div><dt>Latest trusted identity event</dt><dd>{verification ? label(verification.type) : 'None observed'}</dd></div>
      </dl>
    </Card>
    <div className="investigation-grid">
      <Card title="Event timeline" action={<span className="badge badge-slate">{data.timeline.length} events</span>}>
        <p className="card-note">Transcript turns appear in sequence. Only allowlisted safe text is displayed.</p>
        {!data.timeline.length ? <Empty>No timeline evidence is available.</Empty> :
          <ol className="timeline">{data.timeline.map(item => {
            const speech = /_MESSAGE$/.test(item.type)
            return <li id={`event-${item.seq}`} key={item.seq} className={selected === item.seq ? 'event-selected' : ''}>
              <span className={`event-number ${item.trusted ? 'trusted' : ''}`}>{item.seq}</span>
              <div><div className="event-heading"><strong>{label(item.type)}</strong>
                {!speech && <Badge value={item.trusted ? 'Trusted' : 'Unattested'} />}
                {item.at && <span className="muted small">{dateTime(item.at)} UTC</span>}</div>
                {speech && <p className={item.detail === '[REDACTED]' ? 'redacted' : ''}>
                  {item.detail === '[REDACTED]' ? 'Transcript redacted' : item.detail}</p>}
              </div>
            </li>
          })}</ol>}
      </Card>
      <div className="side-stack">
        <Card title="Policy findings" action={<span className="badge badge-slate">{data.findingCount} findings</span>}>
          {data.findings.length ? <ul className="finding-list">{data.findings.map(item => <li key={item.findingId}>
            <div className="row-between"><strong>{item.policyId} · {label(item.reasonCode)}</strong><Badge value={item.severity} /></div>
            <p>{item.explanation}</p>
            {item.eventSequences.length > 0 && <>
              <p className="small muted">Evidence {findingsDescription(item)}</p>
              <div className="inline">{item.eventSequences.map(seq =>
                <a className="text-link" key={seq} href={`#event-${seq}`} onClick={() => setSelected(seq)}>Event {seq}</a>)}</div>
            </>}
          </li>)}</ul> : <Empty>No findings were recorded.</Empty>}
          {data.findingsTruncated && <p className="card-note">Some findings were omitted by the policy limit.</p>}
        </Card>
        <ReviewPanel data={data} reload={reload} />
      </div>
    </div>
  </>
}

export function AuditDetails() {
  const { id } = useParams()
  const resource = useResource(endpoint(`/audits/${encodeURIComponent(id)}`))
  return <Load resource={resource}>{data => <AuditContent key={data.id} data={data} reload={resource.reload} />}</Load>
}
