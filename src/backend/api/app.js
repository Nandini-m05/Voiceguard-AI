import { randomUUID, timingSafeEqual } from 'node:crypto'
import cors from 'cors'
import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { AuditInputError, engineVersion } from '../engine/audit-call.js'
import { baselinePolicy } from '../policies/baseline.js'
import { createCallRepository } from '../repositories/calls.js'
import { createAuditRepository } from '../repositories/audits.js'
import { categories, readDataset } from '../simulator/dataset.js'
import { generateCalls } from '../simulator/generate.js'
import { identifier, syntheticGrant, tokenDigest } from './config.js'
import { HttpError } from './errors.js'

const verdict = z.enum(['PASS', 'FAIL', 'REVIEW_REQUIRED'])
const decimal = max => z.string().regex(/^[1-9]\d*$/).max(3).transform(Number).pipe(z.number().max(max))
const pageSize = decimal(100).optional().transform(value => value ?? 25)
const cursor = z.string().regex(/^[1-9]\d{0,18}$/)
  .refine(value => value.length < 19 || value <= '9223372036854775807').optional()
const auditList = z.strictObject({
  after: cursor, limit: pageSize, verdict: verdict.optional(), agentId: identifier.optional(),
  callId: identifier.optional(), reviewed: z.enum(['true', 'false']).transform(value => value === 'true').optional(),
  policyVersion: identifier.optional(), severity: z.enum(['critical', 'high', 'review']).optional(),
  from: z.iso.datetime().optional(), to: z.iso.datetime().optional(),
}).refine(query => !(query.from && query.to) || Date.parse(query.from) < Date.parse(query.to))
const policyList = z.strictObject({ after: identifier.optional(), limit: pageSize })
const metrics = z.strictObject({ from: z.iso.date().optional(), to: z.iso.date().optional(), agentId: identifier.optional() })
const policy = z.strictObject({
  version: identifier, maxFindings: z.number().int().min(1).max(50).default(50),
  activate: z.boolean().default(false),
})
const review = z.strictObject({ outcome: verdict, reason: z.string().trim().min(1).max(1000) })
const simulation = z.strictObject({
  count: z.number().int().min(1).max(25).default(5),
  seed: z.number().int().min(0).max(0xffffffff),
  category: z.enum(categories).default('safe'),
})

function parse(schema, value) {
  const result = schema.safeParse(value)
  if (!result.success) throw new HttpError(400, 'INVALID_REQUEST')
  return result.data
}

function allow(...roles) {
  return (req, _res, next) => {
    if (!roles.some(role => req.principal.roles.includes(role))) return next(new HttpError(403, 'FORBIDDEN'))
    next()
  }
}

function authenticate(credentials) {
  return (req, res, next) => {
    const token = /^Bearer ([A-Za-z0-9._~-]{32,256})$/i.exec(req.get('Authorization') ?? '')?.[1]
    const digest = token ? tokenDigest(token) : null
    const principal = digest && credentials.find(item => timingSafeEqual(item.digest, digest))
    if (!principal) {
      res.set('WWW-Authenticate', 'Bearer')
      return next(new HttpError(401, 'UNAUTHORIZED'))
    }
    req.principal = principal
    next()
  }
}

function errorResponse(error) {
  if (error instanceof HttpError) return { status: error.status, code: error.code }
  if (error instanceof AuditInputError) return {
    status: ['PAYLOAD_LIMIT_EXCEEDED', 'EVENT_LIMIT_EXCEEDED'].includes(error.code) ? 413 : 400,
    code: error.code,
  }
  if (error.type === 'entity.too.large') return { status: 413, code: 'PAYLOAD_TOO_LARGE' }
  if (error.type === 'entity.parse.failed') return { status: 400, code: 'INVALID_JSON' }
  if (['encoding.unsupported', 'charset.unsupported'].includes(error.type)) {
    return { status: 415, code: 'UNSUPPORTED_CONTENT_ENCODING' }
  }
  if (/^08/.test(error.code ?? '') ||
      ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', '57P01', '57P02', '57P03', '53300', '57014'].includes(error.code) ||
      ['Connection terminated unexpectedly', 'Connection terminated due to connection timeout',
        'timeout exceeded when trying to connect'].includes(error.message)) {
    return { status: 503, code: 'DATABASE_UNAVAILABLE' }
  }
  return { status: 500, code: 'INTERNAL_ERROR' }
}

async function submitBatch(calls, items, grant) {
  const results = []
  for (const [index, item] of items.entries()) {
    try {
      const record = await calls.ingest(item.input, { ...grant, exclude: item.exclude })
      results.push({ index, status: record.duplicate ? 200 : 202, ...record })
    } catch (error) {
      if (!(error instanceof HttpError || error instanceof AuditInputError) || error.status >= 500) throw error
      results.push({ index, ...errorResponse(error) })
    }
  }
  return results
}

export function createApp({ pool, config, logger = event => console.log(JSON.stringify(event)) }) {
  const app = express()
  app.set('trust proxy', config.trustProxyHops || false)
  const calls = createCallRepository(pool)
  const audits = createAuditRepository(pool)
  const router = express.Router()
  const readAccess = allow('reader', 'reviewer', 'admin')
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    req.requestId = randomUUID()
    res.set({ 'X-Request-ID': req.requestId, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    const start = performance.now()
    res.on('finish', () => logger({ event: 'http_request', requestId: req.requestId,
      method: req.method, route: req.route?.path ?? null, status: res.statusCode,
      durationMs: Math.round(performance.now() - start) }))
    next()
  })
  app.use(cors({
    origin(origin, callback) {
      if (!origin) return callback(null, false)
      if (config.origins.includes(origin)) return callback(null, true)
      callback(new HttpError(403, 'ORIGIN_FORBIDDEN'))
    },
    exposedHeaders: ['X-Request-ID', 'Location'],
  }))
  app.get('/health', (_req, res) => res.json({ status: 'ok' }))
  app.get('/ready', async (_req, res) => {
    try {
      const { rowCount } = await pool.query(
        `SELECT p.version
           FROM audit_private.active_policy p
           JOIN audit_private.schema_migrations m ON m.name = '003_benchmark_timing.sql'
          WHERE p.singleton`)
      if (rowCount !== 1) throw new Error('Migration incomplete')
      res.json({ status: 'ready', engineVersion })
    } catch {
      throw new HttpError(503, 'NOT_READY')
    }
  })

  router.use(rateLimit({ windowMs: 60000, limit: config.rateLimit, standardHeaders: 'draft-8',
    legacyHeaders: false, handler: (_req, _res, next) => next(new HttpError(429, 'RATE_LIMITED')) }))
  router.use(authenticate(config.credentials))
  router.get('/session', (req, res) => {
    res.json({ id: req.principal.id, roles: req.principal.roles, simulationEnabled: config.simulationEnabled })
  })
  router.use((req, _res, next) => {
    if (req.method === 'POST' && !req.is('application/json')) return next(new HttpError(415, 'JSON_REQUIRED'))
    next()
  })
  router.use(express.json({ limit: '2mb', inflate: false }))

  router.post('/calls', allow('ingest'), async (req, res) => {
    const result = await calls.ingest(req.body, req.principal.ingest)
    res.location(`/api/v1/jobs/${result.jobId}`).status(result.duplicate ? 200 : 202).json(result)
  })
  router.post('/calls/batch', allow('ingest'), async (req, res) => {
    const { calls: items } = parse(z.strictObject({ calls: z.array(z.unknown()).min(1).max(config.maxBatch) }), req.body)
    const results = await submitBatch(calls, items.map(input => ({ input })), req.principal.ingest)
    res.status(207).json({ results })
  })
  router.get('/jobs', allow('ingest', 'reader', 'reviewer', 'admin'), async (req, res) => {
    const { ids } = parse(z.strictObject({ ids: z.string().max(1849).transform(value => value.split(','))
      .pipe(z.array(z.uuid()).min(1).max(50)) }), req.query)
    const globalRead = req.principal.roles.some(role => role !== 'ingest')
    res.json(await calls.getJobs(ids, globalRead ? null : req.principal.ingest.agentId))
  })
  router.get('/jobs/:id', allow('ingest', 'reader', 'reviewer', 'admin'), async (req, res) => {
    const globalRead = req.principal.roles.some(role => role !== 'ingest')
    const job = await calls.getJob(parse(z.uuid(), req.params.id), globalRead ? null : req.principal.ingest.agentId)
    if (!job) throw new HttpError(404, 'JOB_NOT_FOUND')
    res.json(job)
  })
  router.get('/audits', readAccess, async (req, res) => res.json(await audits.list(parse(auditList, req.query))))
  router.get('/overview', readAccess, async (req, res) => {
    const { days } = parse(z.strictObject({ days: z.enum(['7', '14', '30']).default('7') }), req.query)
    const [overview, recent] = await Promise.all([audits.overview(Number(days)), audits.list({ limit: 5 })])
    res.json({ ...overview, recent: recent.items })
  })
  router.get('/benchmarks', readAccess, async (_req, res) => res.json(await audits.benchmarks()))
  router.get('/benchmark/runtime', allow('admin'), (_req, res) => {
    if (!config.benchmarkTelemetry) throw new HttpError(404, 'NOT_FOUND')
    res.json({ peakRssKiB: process.resourceUsage().maxRSS, uptimeSeconds: process.uptime() })
  })
  router.get('/audits/:id', readAccess, async (req, res) => {
    const audit = await audits.detail(parse(z.uuid(), req.params.id))
    if (!audit) throw new HttpError(404, 'AUDIT_NOT_FOUND')
    res.json(audit)
  })
  router.get('/metrics', readAccess, async (req, res) => {
    const { from, to, agentId } = parse(metrics, req.query)
    const day = 86400000
    const end = to ?? new Date(Date.now() + day).toISOString().slice(0, 10)
    const start = from ?? new Date(Date.parse(end) - 7 * day).toISOString().slice(0, 10)
    const span = Date.parse(end) - Date.parse(start)
    if (!(span >= day && span <= 31 * day)) throw new HttpError(400, 'INVALID_METRICS_WINDOW')
    res.json(await audits.metrics({ from: start, to: end, agentId }))
  })
  router.get('/policies', readAccess, async (req, res) => {
    res.json({ ...await audits.policies(parse(policyList, req.query)), rules: baselinePolicy.rules })
  })
  router.post('/policies', allow('admin'), async (req, res) => {
    res.status(201).json(await audits.publishPolicy(parse(policy, req.body)))
  })
  router.post('/audits/:id/reviews', allow('reviewer', 'admin'), async (req, res) => {
    const decision = await audits.review(parse(z.uuid(), req.params.id), req.principal.id, parse(review, req.body))
    if (!decision) throw new HttpError(404, 'AUDIT_NOT_FOUND')
    res.status(201).json(decision)
  })
  router.post('/audits/:id/re-audit', allow('admin'), async (req, res) => {
    const { policyVersion } = parse(z.strictObject({ policyVersion: identifier }), req.body)
    const result = await calls.reaudit(parse(z.uuid(), req.params.id), policyVersion)
    res.location(`/api/v1/jobs/${result.jobId}`).status(result.duplicate ? 200 : 202).json(result)
  })
  router.post('/simulations', allow('admin'), async (req, res) => {
    if (!config.simulationEnabled) throw new HttpError(403, 'SIMULATION_DISABLED')
    const options = parse(simulation, req.body)
    const dataset = await readDataset('sample')
    const inputs = Array.from(generateCalls(dataset, options)).flatMap(item =>
      Array.from({ length: item.copies }, () => ({ input: item.call, exclude: item.excludedSequences })))
    res.status(207).json({ results: await submitBatch(calls, inputs, syntheticGrant) })
  })
  app.use('/api/v1', router)
  app.use((_req, _res, next) => next(new HttpError(404, 'NOT_FOUND')))
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error)
    const { status, code } = errorResponse(error)
    if (status >= 500) logger({ event: 'http_error', requestId: req.requestId, code })
    res.status(status).json({ error: { code, requestId: req.requestId } })
  })
  return app
}
