import { Link } from 'react-router-dom'
import { describeError } from './api.js'

const shapes = {
  shield: 'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z',
  home: 'm3 10 9-7 9 7v10H3zM9 20v-6h6v6',
  search: 'M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 5 5',
  layers: 'm12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 5 9 5 9-5',
  clipboard: 'M8 4H5v17h14V4h-3m-8-1h8v4H8zM8 13l3 3 5-5',
  flask: 'M9 3h6m-5 0v8l-6 9h16l-6-9V3M7 16h10',
  chart: 'M4 20v-5m5 5V9m5 11v-7m5 7V4',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-15v5l4 2',
  headset: 'M3 13a9 9 0 0 1 18 0m-18 0v5h4v-6H3m18 1v5h-4v-6h4',
  check: 'm5 12 4 4L19 6',
  cross: 'm6 6 12 12M18 6 6 18',
  alert: 'M12 3 2 20h20L12 3Zm0 6v5m0 3h.01',
  arrow: 'm9 6 6 6-6 6',
  logout: 'M10 4H4v16h6m5-12 4 4-4 4m-7-4h11',
  calendar: 'M4 6h16v15H4zM4 10h16M8 3v5m8-5v5',
  menu: 'M4 6h16M4 12h16M4 18h16',
  lock: 'M5 10h14v11H5zm3 0V6a4 4 0 0 1 8 0v4',
  refresh: 'M20 10a8 8 0 0 0-14-5L3 8m0-5v5h5m-4 6a8 8 0 0 0 14 5l3-3m0 5v-5h-5',
}
export function Icon({ name, size = 20 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={shapes[name]} />
  </svg>
}

export const statuses = {
  PASS: ['PASS', 'green'],
  FAIL: ['FAIL', 'red'],
  REVIEW_REQUIRED: ['Review required', 'amber'],
  critical: ['Critical', 'red'],
  high: ['High', 'amber'],
  review: ['Review', 'amber'],
  completed: ['Completed', 'green'],
  pending: ['Pending', 'slate'],
  running: ['Running', 'teal'],
  failed: ['Failed', 'red'],
}
export function Badge({ value }) {
  const [label, tone] = statuses[value] ?? [value, 'slate']
  return <span className={`badge badge-${tone}`}>{label}</span>
}

export function PageHead({ title, description, actions }) {
  return <header className="page-head"><div><h1>{title}</h1><p>{description}</p></div>{actions}</header>
}

export function Card({ title, action, children, className = '' }) {
  return <section className={`card ${className}`}>
    {title && <div className="card-head"><h2>{title}</h2>{action}</div>}{children}
  </section>
}

export function Empty({ children = 'No records to display.' }) {
  return <div className="empty"><Icon name="search" /><p>{children}</p></div>
}

export function ErrorBox({ error, retry }) {
  return <div className="error-box" role="alert">
    <Icon name="alert" /><div><strong>{describeError(error)}</strong>
      {error.requestId && <div className="small">Request ID {error.requestId}</div>}</div>
    {retry && <button className="button" onClick={retry}>Try again</button>}
  </div>
}

export function Load({ resource, children }) {
  if (resource.loading) return <div className="loading" role="status"><span className="spinner" /> Loading data…</div>
  if (resource.error) return <ErrorBox error={resource.error} retry={resource.reload} />
  return children(resource.data)
}

export const integer = value => Number(value ?? 0).toLocaleString()
export const percent = value => value == null ? '—' :
  new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(value)
const dateFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
})
export const dateTime = value => value ? dateFormatter.format(new Date(value)) : '—'
export const label = value => value.toLowerCase().replaceAll('_', ' ').replace(/^./, c => c.toUpperCase())

export function Metric({ name, value, icon, tone = 'teal', note }) {
  return <Card className="metric">
    <span className={`metric-icon tone-${tone}`}><Icon name={icon} size={25} /></span>
    <div><h2>{name}</h2><strong className="metric-value">{value}</strong>
      {note && <p>{note}</p>}</div>
  </Card>
}

export function Table({ headings, children, caption, className = '' }) {
  return <div className={`table-scroll ${className}`} tabIndex={0} role="region" aria-label={caption}>
    <table><caption className="sr-only">{caption}</caption>
      <thead><tr>{headings.map(text => <th scope="col" key={text}>{text}</th>)}</tr></thead>
      <tbody>{children}</tbody></table>
  </div>
}

export function AuditTable({ items, review = false, compact = false }) {
  if (!items.length) return <Empty>No audits match these criteria.</Empty>
  const headings = ['Call ID', 'Agent', 'Verdict', ...(compact ? [] : ['Policy version']), 'Audited (UTC)', ...(review ? ['Review'] : [])]
  return <Table headings={headings} caption={review ? 'Audits requiring review' : 'Audit records'}
    className={compact ? 'compact-audit' : 'standard-audit'}>
    {items.map(item => <tr key={item.id}>
      <td><Link className="record-link mono" to={`/audits/${item.id}`}>{item.callId}</Link></td>
      <td>{item.agentId}</td><td><Badge value={item.verdict} /></td>
      {!compact && <td className="mono small">{item.policyVersion}</td>}
      <td className="nowrap">{dateTime(item.auditedAt)}</td>
      {review && <td>{item.reviewed ? 'Reviewed' : 'Awaiting review'}</td>}
    </tr>)}
  </Table>
}

export function Pager({ previous, following }) {
  if (!previous && !following) return null
  return <nav className="pager" aria-label="Pagination">
    <button className="button" disabled={!previous} onClick={previous ?? undefined}>Previous</button>
    <button className="button" disabled={!following} onClick={following ?? undefined}>Next</button>
  </nav>
}
