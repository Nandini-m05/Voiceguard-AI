import { createHash } from 'node:crypto'
import { z } from 'zod'

export const identifier = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/)
const protectedTypes = [
  'CALL_STARTED', 'CALL_ENDED', 'IDENTITY_VERIFIED', 'VERIFICATION_REVOKED', 'SENSITIVE_DISCLOSURE',
  'CONSENT_GRANTED', 'CONSENT_WITHDRAWN', 'RECORDING_STARTED', 'RECORDING_CAPTURED', 'RECORDING_STOPPED',
  'COMMITMENT_APPROVED', 'FINANCIAL_COMMITMENT', 'OPT_OUT', 'COLLECTION_ATTEMPT',
]
export const syntheticGrant = Object.freeze({
  agentId: 'synthetic-agent', integrationId: 'synthetic-gateway',
  events: Object.freeze(protectedTypes), completeCoverage: true,
})
const bounded = (min, max, fallback) => z.coerce.number().int().min(min).max(max).default(fallback)
const roles = z.enum(['ingest', 'reader', 'reviewer', 'admin'])
const credential = z.strictObject({
  id: identifier,
  token: z.string().regex(/^[A-Za-z0-9._~-]{32,256}$/),
  roles: z.array(roles).min(1).max(4),
  ingest: z.strictObject({
    agentId: identifier,
    integrationId: identifier,
    completeCoverage: z.boolean(),
    events: z.array(z.enum(protectedTypes)).min(1).max(protectedTypes.length),
  }).optional(),
}).refine(principal => principal.roles.includes('ingest') === Boolean(principal.ingest))

const environment = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: bounded(1, 65535, 8080),
  CORS_ORIGIN: z.string().default(''),
  VG_AUTH_KEYS: z.string().min(1),
  SIMULATIONS_ENABLED: z.enum(['true', 'false']).default('false'),
  BENCHMARK_TELEMETRY: z.enum(['true', 'false']).default('false'),
  DATABASE_POOL_MAX: bounded(1, 10, 10),
  TRUST_PROXY_HOPS: bounded(0, 2, 0),
  MAX_BATCH_SIZE: bounded(1, 100, 25),
  AUDIT_WORKERS: bounded(1, 4, 1),
  WORKER_BATCH_SIZE: bounded(1, 25, 5),
  WORKER_LEASE_MS: bounded(100, 300000, 30000),
  WORKER_MAX_ATTEMPTS: bounded(1, 10, 4),
  WORKER_RETRY_BASE_MS: bounded(10, 60000, 500),
  WORKER_POLL_MS: bounded(10, 5000, 100),
  REQUESTS_PER_MINUTE: bounded(1, 100000, 240),
})

export function tokenDigest(token) {
  return createHash('sha256').update(token).digest()
}

export function readConfig(env = process.env) {
  const parsed = environment.safeParse(env)
  if (!parsed.success) throw new Error('Invalid backend environment configuration')
  const config = parsed.data
  let credentials
  try {
    credentials = z.array(credential).min(1).max(100).parse(JSON.parse(config.VG_AUTH_KEYS))
  } catch {
    throw new Error('Invalid VG_AUTH_KEYS configuration')
  }
  if (new Set(credentials.map(item => item.token)).size !== credentials.length ||
      new Set(credentials.map(item => item.id)).size !== credentials.length) {
    throw new Error('Credential IDs and tokens must be unique')
  }
  if (config.NODE_ENV === 'production' && config.SIMULATIONS_ENABLED === 'true') {
    throw new Error('Synthetic simulations require an isolated development environment')
  }
  const origins = config.CORS_ORIGIN.split(',').map(value => value.trim()).filter(Boolean)
  for (const origin of origins) {
    const url = new URL(origin)
    if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid CORS origin')
  }
  return {
    databaseUrl: config.DATABASE_URL, host: config.HOST, port: config.PORT,
    origins, maxBatch: config.MAX_BATCH_SIZE, rateLimit: config.REQUESTS_PER_MINUTE,
    databasePoolMax: config.DATABASE_POOL_MAX, trustProxyHops: config.TRUST_PROXY_HOPS,
    simulationEnabled: config.SIMULATIONS_ENABLED === 'true',
    benchmarkTelemetry: config.BENCHMARK_TELEMETRY === 'true', workers: config.AUDIT_WORKERS,
    credentials: credentials.map(({ token, ...item }) => ({ ...item, digest: tokenDigest(token) })),
    worker: {
      batchSize: config.WORKER_BATCH_SIZE, leaseMs: config.WORKER_LEASE_MS,
      maxAttempts: config.WORKER_MAX_ATTEMPTS, retryBaseMs: config.WORKER_RETRY_BASE_MS,
      pollMs: config.WORKER_POLL_MS,
    },
  }
}
