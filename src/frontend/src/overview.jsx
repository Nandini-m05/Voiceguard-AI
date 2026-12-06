import { useState } from 'react'
import { Link } from 'react-router-dom'
import { endpoint } from './api'
import { Chart } from './charts'
import { useResource } from './session'
import { AuditTable, Card, Empty, Icon, integer, Load, Metric, PageHead, percent, Table } from './ui'

export default function Overview() {
  const [days, setDays] = useState('7')
  const overview = useResource(endpoint('/overview', { days }))
  return <>
    <PageHead title="Overview" description="Audit outcomes, policy violations, and processing health."
      actions={<label className="date-control"><Icon name="calendar" /><span className="sr-only">Reporting period</span>
        <select value={days} onChange={event => setDays(event.target.value)}>
          <option value="7">Last 7 days</option><option value="14">Last 14 days</option><option value="30">Last 30 days</option>
        </select></label>} />
    <Load resource={overview}>{({ summary, queue, trend, agents, recent }) => {
      const count = status => queue.find(item => item.status === status)?.count ?? 0
      const share = value => Number(summary.total) ? `${percent(value / summary.total)} of audited calls` : 'No audits in this period'
      return <>
        <div className="metric-grid">
          <Metric name="Total audited" value={integer(summary.total)} icon="headset" note={`Last ${days} days · UTC`} />
          <Metric name="Passed" value={integer(summary.passed)} icon="check" tone="green" note={share(summary.passed)} />
          <Metric name="Failed" value={integer(summary.failed)} icon="cross" tone="red" note={share(summary.failed)} />
          <Metric name="Review required" value={integer(summary.reviewRequired)} icon="clock" tone="amber" note={share(summary.reviewRequired)} />
        </div>
        <div className="dash-grid">
          <Card title="Violation trends">
            <p className="card-note">Failed and review-required audits by day (UTC)</p>
            <Chart title="Daily failed and review-required audits"
              labels={trend.map(day => day.day.slice(5))}
              series={[
                { name: 'Failed', values: trend.map(day => Number(day.failed)) },
                { name: 'Review required', values: trend.map(day => Number(day.reviewRequired)) },
              ]}
              accessibleSummary={trend.map(day => `${day.day}: ${day.failed} failed, ${day.reviewRequired} review required`).join('. ')} />
          </Card>
          <div className="side-stack">
            <Card title="Queue health" action={<button className="icon-button" title="Refresh overview"
              aria-label="Refresh overview" onClick={overview.reload}><Icon name="refresh" size={17} /></button>}>
              <dl className="queue-list">
                <div><dt>Pending</dt><dd>{integer(count('pending'))}</dd></div>
                <div><dt>Processing</dt><dd>{integer(count('running'))}</dd></div>
                <div><dt>Expired leases</dt><dd>{integer(queue.find(item => item.status === 'running')?.expired)}</dd></div>
                <div><dt>Technical failures</dt><dd>{integer(count('failed'))}</dd></div>
              </dl>
            </Card>
            <Card title="Critical findings" action={<Link className="text-link" to="/calls?severity=critical">View audits <Icon name="arrow" size={14} /></Link>}>
              <p className="critical-count"><Icon name="alert" /><strong>{integer(summary.critical)}</strong> stored critical findings</p>
              {Number(summary.truncated) > 0 && <p className="card-note">Includes visible findings from truncated audits only.</p>}
            </Card>
          </div>
        </div>
        <div className="dash-grid lower">
          <Card title="Recent audits" action={<Link className="text-link" to="/calls">Call explorer <Icon name="arrow" size={14} /></Link>}>
            <AuditTable items={recent} compact />
          </Card>
          <Card title="Agents">
            {agents.length ? <Table headings={['Agent', 'Audited', 'Failed', 'Review']} caption="Agent activity during this period">
              {agents.map(agent => <tr key={agent.agentId}>
                <td><Link className="record-link" to={`/calls?agentId=${encodeURIComponent(agent.agentId)}`}>{agent.agentId}</Link></td>
                <td>{integer(agent.total)}</td><td>{integer(agent.failed)}</td><td>{integer(agent.reviewRequired)}</td>
              </tr>)}
            </Table> : <Empty>No agents registered.</Empty>}
          </Card>
        </div>
      </>
    }}</Load>
  </>
}
