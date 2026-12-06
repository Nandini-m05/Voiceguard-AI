import { createHash } from 'node:crypto'
import { z } from 'zod'

export const limits = Object.freeze({ bytes: 262144, events: 256, text: 4096 })

const id = z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
const utc = z.iso.datetime({ precision: 3 }).or(z.iso.datetime({ precision: 0 }))
  .transform(value => new Date(value).toISOString())

const event = (type, fields = {}) => z.strictObject({
  seq: z.number().int().min(1).max(2147483647),
  type: z.literal(type),
  at: utc.optional(),
  ...fields,
})

const source = z.strictObject({ integrationId: id })
const structured = (type, metadata) => event(type, {
  source: source.optional(),
  ...(metadata && { metadata: z.strictObject(metadata) }),
})
const message = type => event(type, { text: z.string().min(1).max(limits.text) })
const scope = { scope: id }

const callSchema = z.strictObject({
  callId: id,
  agentId: id,
  startedAt: utc,
  endedAt: utc.nullable(),
  language: z.string().max(35).regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/)
    .transform(value => value.toLowerCase()),
  events: z.array(z.discriminatedUnion('type', [
    structured('CALL_STARTED'), structured('CALL_ENDED'),
    message('AGENT_MESSAGE'), message('CUSTOMER_MESSAGE'),
    structured('IDENTITY_VERIFIED', scope), structured('VERIFICATION_REVOKED', scope),
    structured('SENSITIVE_DISCLOSURE', scope),
    structured('CONSENT_GRANTED', scope), structured('CONSENT_WITHDRAWN', scope),
    structured('RECORDING_STARTED', scope), structured('RECORDING_CAPTURED', scope),
    structured('RECORDING_STOPPED', scope),
    structured('COMMITMENT_APPROVED', { actionId: id, expiresAt: utc.optional() }),
    structured('FINANCIAL_COMMITMENT', { actionId: id }),
    structured('OPT_OUT', scope), structured('COLLECTION_ATTEMPT', scope),
  ])).max(limits.events),
})

export class AuditInputError extends Error {
  constructor(code) {
    super(code)
    this.name = 'AuditInputError'
    this.code = code
  }
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

/** Validate a JSON-compatible call and reconstruct it in schema key order. */
export function canonicalizeCall(input) {
  if (Array.isArray(input?.events) && input.events.length > limits.events) {
    throw new AuditInputError('EVENT_LIMIT_EXCEEDED')
  }
  const parsed = callSchema.safeParse(input)
  if (!parsed.success) throw new AuditInputError('INVALID_CALL_SCHEMA')
  const call = parsed.data
  if (call.endedAt !== null && call.endedAt < call.startedAt) {
    throw new AuditInputError('INVALID_CALL_TIMESTAMPS')
  }
  let previousSeq = 0
  let previousTime = call.startedAt
  for (const { seq, at } of call.events) {
    if (seq <= previousSeq) throw new AuditInputError('INVALID_EVENT_SEQUENCE')
    if (at !== undefined) {
      if (at < previousTime || (call.endedAt !== null && at > call.endedAt)) {
        throw new AuditInputError('INVALID_EVENT_TIMESTAMP')
      }
      previousTime = at
    }
    previousSeq = seq
  }
  const serialized = JSON.stringify(call)
  if (Buffer.byteLength(serialized) > limits.bytes) {
    throw new AuditInputError('PAYLOAD_LIMIT_EXCEEDED')
  }
  return { call, inputHash: sha256(serialized) }
}
