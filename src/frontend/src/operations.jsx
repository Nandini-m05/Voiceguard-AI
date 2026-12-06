import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { endpoint } from './api'
import { useResource, useSession } from './session'
import { Badge, Card, dateTime, Empty, ErrorBox, Icon, Load, PageHead, Pager, Table } from './ui'

export function Policies() {
  const { api, isAdmin } = useSession()
  const [trail, setTrail] = useState([])
  const [publishing, setPublishing] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState('')
  const resource = useResource(endpoint('/policies', { limit: 15, after: trail.at(-1) }))
  async function publish(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    setError(null)
    setPending(true)
    try {
      const result = await api(endpoint('/policies'), { method: 'POST', body: {
        version: values.get('version').trim(), maxFindings: Number(values.get('maxFindings')),
        activate: values.has('activate'),
      } })
      setNotice(`Published ${result.version}${result.active ? ' and activated it for new calls' : ''}.`)
      setPublishing(false)
      setTrail([])
      resource.reload()
    } catch (failure) { setError(failure) }
    finally { setPending(false) }
  }
  return <>
    <PageHead title="Policy registry" description="Inspect the rule catalog, policy versions, and active configuration."
      actions={isAdmin && !publishing && <button className="button primary" onClick={() => { setError(null); setPublishing(true) }}>Publish version</button>} />
    {notice && <p className="notice" role="status">{notice}</p>}
    {publishing && <Card title="Publish a policy version">
      <form className="stack narrow" onSubmit={publish}>
        <label>Version identifier<input name="version" required maxLength={128} placeholder="voiceguard-v2" /></label>
        <label>Maximum findings per audit<input name="maxFindings" type="number" min={1} max={50} defaultValue={50} required /></label>
        <label className="checkbox"><input name="activate" type="checkbox" /> Activate for new calls</label>
        <p className="muted small">Published versions are immutable. Rule logic is supplied by the pinned engine.</p>
        {error && <ErrorBox error={error} />}
        <div className="inline"><button className="button primary" disabled={pending}>{pending ? 'Publishing…' : 'Publish policy'}</button>
          <button type="button" className="button" onClick={() => setPublishing(false)} disabled={pending}>Cancel</button></div>
      </form>
    </Card>}
    <Load resource={resource}>{({ items, nextCursor, rules }) => <>
      <Card title="Policy versions">
        {items.length ? <Table headings={['Version', 'Status', 'Maximum findings', 'Published (UTC)']} caption="Policy versions">
          {items.map(item => <tr key={item.version}><td className="mono">{item.version}</td>
            <td><span className={`badge badge-${item.active ? 'teal' : 'slate'}`}>{item.active ? 'Active' : 'Inactive'}</span></td>
            <td>{item.maxFindings}</td><td>{dateTime(item.createdAt)}</td></tr>)}
        </Table> : <Empty>No policy versions available.</Empty>}
        <Pager previous={trail.length ? () => setTrail(trail.slice(0, -1)) : null}
          following={nextCursor ? () => setTrail([...trail, nextCursor]) : null} />
      </Card>
      <Card title="Rule catalog">
        <Table headings={['Rule', 'Policy definition', 'Severity']} caption="Engine policy definitions">
          {Object.entries(rules).map(([id, rule]) => <tr key={id}><td className="mono">{id}</td>
            <td>{rule.title}</td><td><Badge value={rule.severity} /></td></tr>)}
        </Table>
      </Card>
    </>}</Load>
  </>
}

const categories = [
  ['safe', 'Safe calls'], ['violation', 'Confirmed violations'], ['ambiguous', 'Ambiguous conversations'],
  ['incomplete', 'Incomplete calls'], ['missing', 'Missing events'], ['conflicting', 'Conflicting events'],
  ['duplicate', 'Duplicate submissions'], ['adversarial', 'Adversarial transcripts'],
  ['unicode', 'Unicode transcripts'], ['multilingual', 'Multilingual calls'],
]
const finished = new Set(['completed', 'failed'])
const batchStatus = { 200: 'Duplicate submission', 202: 'Accepted', 400: 'Rejected', 403: 'Forbidden', 409: 'Conflict', 413: 'Too large' }
const initialJob = id => ({ id, status: 'pending' })

export function Simulations() {
  const { api, isAdmin, identity } = useSession()
  const [submitting, setSubmitting] = useState(false)
  const [failure, setFailure] = useState(null)
  const [pollError, setPollError] = useState(null)
  const [pollAttempt, setPollAttempt] = useState(0)
  const [run, setRun] = useState(null)
  const [jobs, setJobs] = useState({})
  const unfinished = run?.ids.filter(id => !finished.has(jobs[id]?.status)).join(',') ?? ''
  const allowed = isAdmin && identity.simulationEnabled

  useEffect(() => {
    if (!unfinished || pollError) return undefined
    const controller = new AbortController()
    let timeout
    async function poll() {
      try {
        const { items } = await api(endpoint('/jobs', { ids: unfinished }), { signal: controller.signal })
        if (controller.signal.aborted) return
        setJobs(previous => ({ ...previous, ...Object.fromEntries(items.map(item => [item.id, item])) }))
        if (items.length !== unfinished.split(',').length || items.some(item => !finished.has(item.status))) {
          timeout = setTimeout(poll, 1500)
        }
      } catch (error) { if (!controller.signal.aborted) setPollError(error) }
    }
    poll()
    return () => { controller.abort(); clearTimeout(timeout) }
  }, [api, unfinished, pollAttempt, pollError])

  async function start(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const details = { seed: Number(values.get('seed')), count: Number(values.get('count')), category: values.get('category') }
    setSubmitting(true)
    setFailure(null)
    setPollError(null)
    try {
      const { results } = await api(endpoint('/simulations'), { method: 'POST', body: details })
      const ids = Array.from(new Set(results.map(item => item.jobId).filter(Boolean)))
      setJobs(Object.fromEntries(ids.map(id => [id, initialJob(id)])))
      setRun({ details, results, ids })
    } catch (error) { setFailure(error) }
    finally { setSubmitting(false) }
  }
  const done = run?.ids.filter(id => finished.has(jobs[id]?.status)).length ?? 0
  const completed = run?.ids.filter(id => jobs[id]?.status === 'completed').length ?? 0
  return <>
    <PageHead title="Simulation lab" description="Generate reproducible synthetic calls and monitor their audit jobs." />
    <Card title="Run a simulation">
      {!allowed ? <div className="notice"><Icon name="lock" size={17} />{isAdmin ?
        'Simulations are disabled in this environment.' : 'Only administrators can start simulations.'}</div> :
        <form onSubmit={start} className="simulation-form">
          <label>Scenario<select name="category" aria-label="Scenario">{categories.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></label>
          <label>Call count<input name="count" type="number" min={1} max={25} required defaultValue={5} /></label>
          <label>Seed<input name="seed" type="number" min={0} max={4294967295} required defaultValue={41204} /></label>
          <button className="button primary" disabled={submitting || Boolean(unfinished)}>{submitting ? 'Submitting…' : 'Start simulation'}</button>
        </form>}
      {failure && <ErrorBox error={failure} />}
    </Card>
    <Card title="Run results">
      {!run ? <Empty>Start a simulation to see its jobs and audit results.</Empty> : <>
        <div className="progress-row">
          <p role="status">{done} of {run.ids.length} jobs finished · {completed} completed · Seed {run.details.seed}</p>
          {run.ids.length > 0 && <progress max={run.ids.length} value={done} aria-label="Simulation jobs finished" />}
        </div>
        {pollError && <ErrorBox error={pollError} retry={() => { setPollError(null); setPollAttempt(value => value + 1) }} />}
        <Table headings={['Submission', 'Job ID', 'Status', 'Audit']} caption="Simulation run results">
          {run.results.map(item => <tr key={item.index}>
            <td>{item.index + 1} · {batchStatus[item.status] ?? item.status}</td>
            <td className="mono small">{item.jobId ?? item.code ?? '—'}</td>
            <td>{item.jobId ? <Badge value={jobs[item.jobId]?.status ?? 'pending'} /> : '—'}</td>
            <td>{jobs[item.jobId]?.auditId ? <Link className="record-link" to={`/audits/${jobs[item.jobId].auditId}`}>View audit</Link> : '—'}</td>
          </tr>)}
        </Table>
      </>}
    </Card>
  </>
}
