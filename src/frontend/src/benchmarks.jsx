import { endpoint } from './api'
import { Chart } from './charts'
import { useResource } from './session'
import { Card, Empty, integer, Load, Metric, PageHead, percent, Table } from './ui'

const ms = value => value == null ? '—' : `${Number(value).toFixed(1)} ms`
const rate = value => value == null ? '—' : `${Number(value).toFixed(2)}/s`

export default function Benchmarks() {
  const resource = useResource(endpoint('/benchmarks'))
  return <>
    <PageHead title="Benchmarks" description="Measured durable audit performance and held-out evaluation quality." />
    <Load resource={resource}>{({ items }) => {
      const latest = items[0]
      if (!latest) return <Card title="Recorded benchmarks"><Empty>No benchmark runs have been imported.</Empty></Card>
      const m = latest.metrics
      return <>
        <Card title={latest.config.label ?? 'Recorded benchmark'}>
          <p className="card-note">{latest.config.workload}</p>
          {latest.config.environment && <p className="small muted">{latest.config.environment}</p>}
        </Card>
        <div className="metric-grid">
          <Metric name="Throughput" value={rate(m.throughput)} note={`${integer(m.completed)} completed audits`} icon="chart" />
          <Metric name="Precision" value={percent(m.precision)} note={`${integer(m.labelledCases)} labelled cases`} icon="check" tone="green" />
          <Metric name="Recall" value={percent(m.recall)} note="Confirmed policy findings" icon="search" />
          <Metric name="F1 score" value={percent(m.f1)} note="Confirmed policy findings" icon="flask" />
        </div>
        <div className="dash-grid">
          <Card title="Durable completion latency">
            <div className="latency-labels">{['p50', 'p95', 'p99'].map(key => <div key={key}><span>{key}</span><strong>{ms(m[key])}</strong></div>)}</div>
            <Chart title="Durable completion latency percentiles" type="bar" labels={['p50', 'p95', 'p99']}
              series={[{ name: 'Latency', values: [m.p50, m.p95, m.p99], color: '#087e72' }]} unit=" ms" />
          </Card>
          <div className="side-stack">
            <Metric name="Critical misses" value={m.criticalMisses == null ? '—' : integer(m.criticalMisses)}
              note="Held-out critical violations missed" icon="alert" tone="red" />
            <Metric name="Review coverage" value={percent(m.reviewCoverage)}
              note="Held-out cases routed to review" icon="clock" tone="amber" />
          </div>
        </div>
        <Card title="Run history">
          <Table headings={['Benchmark', 'Measured on', 'Throughput', 'p95', 'Precision', 'Recall']} caption="Imported benchmark runs">
            {items.map(item => <tr key={item.id}><td>{item.config.label}</td><td>{item.config.measuredOn ?? '—'}</td>
              <td>{rate(item.metrics.throughput)}</td><td>{ms(item.metrics.p95)}</td>
              <td>{percent(item.metrics.precision)}</td><td>{percent(item.metrics.recall)}</td></tr>)}
          </Table>
        </Card>
      </>
    }}</Load>
  </>
}
