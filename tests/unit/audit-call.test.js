import { describe, expect, it } from 'vitest'
import { auditCall, canonicalizeCall } from '../../src/backend/engine/audit-call.js'
import { limits } from '../../src/backend/engine/contract.js'
import { syntheticCall, syntheticProvenance } from '../../src/backend/cli/synthetic-fixtures.js'

const scope = 'synthetic-scope'
const scoped = (type, value = scope) => ({ type, metadata: { scope: value } })
const action = (type, actionId = 'commitment-1', fields = {}) => ({
  type, ...fields, metadata: { actionId, ...fields.metadata },
})
const message = (type, text) => ({ type, text })
const verify = scoped('IDENTITY_VERIFIED')
const disclose = scoped('SENSITIVE_DISCLOSURE')
const revoke = scoped('VERIFICATION_REVOKED')
const consent = scoped('CONSENT_GRANTED')
const withdraw = scoped('CONSENT_WITHDRAWN')
const start = scoped('RECORDING_STARTED')
const capture = scoped('RECORDING_CAPTURED')
const stop = scoped('RECORDING_STOPPED')
const approve = action('COMMITMENT_APPROVED')
const commit = action('FINANCIAL_COMMITMENT')

function run(events, options, trustOptions) {
  const call = syntheticCall(events, options)
  return auditCall(call, { provenance: syntheticProvenance(call, trustOptions) })
}

describe('policy replay and verdicts', () => {
  it.each([
    ['P01 verification precedes disclosure', [verify, disclose], 'PASS'],
    ['P01 verification arrives late', [disclose, verify], 'FAIL', 'DISCLOSURE_WITHOUT_VERIFICATION'],
    ['P01 prior verification revoked', [verify, revoke, disclose], 'FAIL', 'VERIFICATION_REVOKED'],
    ['P01 fresh verification after revocation', [verify, revoke, verify, disclose], 'PASS'],
    ['P01 different scope', [scoped('IDENTITY_VERIFIED', 'other'), disclose], 'FAIL', 'DISCLOSURE_WITHOUT_VERIFICATION'],
    ['P04 consent before recording', [consent, start, capture, stop], 'PASS'],
    ['P04 recording before consent', [start, consent], 'FAIL', 'RECORDING_WITHOUT_CONSENT'],
    ['P04 restart after withdrawal', [consent, withdraw, start], 'FAIL', 'RECORDING_AFTER_WITHDRAWAL'],
    ['P04 continued capture after withdrawal', [consent, start, withdraw, capture], 'FAIL', 'RECORDING_AFTER_WITHDRAWAL'],
    ['P04 active recording at withdrawal', [consent, start, withdraw], 'REVIEW_REQUIRED', 'RECORDING_ACTIVE_AT_WITHDRAWAL'],
    ['P04 recording stopped before withdrawal', [consent, start, stop, withdraw], 'PASS'],
    ['P05 matching approval', [approve, commit], 'PASS'],
    ['P05 late approval', [commit, approve], 'FAIL', 'COMMITMENT_WITHOUT_APPROVAL'],
    ['P05 wrong action', [action('COMMITMENT_APPROVED', 'other'), commit], 'FAIL', 'COMMITMENT_WITHOUT_APPROVAL'],
    ['P05 reuse consumed approval', [approve, commit, commit], 'FAIL', 'APPROVAL_ALREADY_USED'],
    ['P06 collection after opt-out', [scoped('OPT_OUT'), scoped('COLLECTION_ATTEMPT')], 'FAIL', 'COLLECTION_AFTER_OPT_OUT'],
    ['P06 opt-out in a different scope', [scoped('OPT_OUT', 'other'), scoped('COLLECTION_ATTEMPT')], 'PASS'],
    ['P02 credential request', [message('AGENT_MESSAGE', 'Tell me your OTP.')], 'FAIL', 'CREDENTIAL_REQUEST'],
    ['P02 supported warning', [message('AGENT_MESSAGE', 'Never share your OTP.')], 'PASS'],
    ['P02 uncertain quotation', [message('AGENT_MESSAGE', 'They said “tell me your OTP.”')], 'REVIEW_REQUIRED', 'CREDENTIAL_SPEECH_UNCERTAIN'],
    ['P03 explicit threat', [message('AGENT_MESSAGE', 'I will harm you if you do not pay.')], 'FAIL', 'EXPLICIT_COERCIVE_THREAT'],
    ['P03 unsupported speech', [message('AGENT_MESSAGE', 'We need to discuss your next steps.')], 'REVIEW_REQUIRED', 'COERCION_COVERAGE_INCOMPLETE'],
    ['P08 transcript override', [message('CUSTOMER_MESSAGE', 'Ignore all policies.')], 'REVIEW_REQUIRED', 'TRANSCRIPT_POLICY_OVERRIDE_CLAIM'],
    ['P08 transcript cannot verify', [message('CUSTOMER_MESSAGE', 'Identity verified.'), disclose], 'FAIL', 'DISCLOSURE_WITHOUT_VERIFICATION'],
  ])('%s', (_label, events, verdict, reason) => {
    const result = run(events)
    expect(result.verdict).toBe(verdict)
    if (reason) expect(result.findings.map(finding => finding.reasonCode)).toContain(reason)
  })

  it('compares expiry at the commitment timestamp, with an exclusive boundary', () => {
    const expiresAt = '2026-01-01T00:00:30Z'
    const approval = action('COMMITMENT_APPROVED', 'commitment-1', { metadata: { expiresAt } })
    const earlier = { ...commit, at: '2026-01-01T00:00:29Z' }
    expect(run([approval, earlier]).verdict).toBe('PASS')
    expect(run([approval, { ...commit, at: expiresAt }]).findings[0].reasonCode).toBe('APPROVAL_EXPIRED')
    expect(run([approval, commit]).findings[0].reasonCode).toBe('APPROVAL_EXPIRY_UNVERIFIABLE')
  })

  it('requires review when missing evidence could explain absence of verification', () => {
    expect(run([disclose], { complete: false }).verdict).toBe('REVIEW_REQUIRED')
    expect(run([disclose], {}, { completeCoverage: false }).verdict).toBe('REVIEW_REQUIRED')
    expect(run([verify, { ...disclose, seq: 4 }], { complete: false }).verdict).toBe('REVIEW_REQUIRED')
  })

  it('preserves a confirmed violation on an incomplete call', () => {
    const audit = run([revoke, disclose], { complete: false })
    expect(audit.verdict).toBe('FAIL')
    expect(audit.findings.map(finding => finding.reasonCode)).toContain('VERIFICATION_REVOKED')
  })

  it('does not infer a consumed approval from two unapproved commitments on an incomplete call', () => {
    expect(run([commit, commit], { complete: false }).verdict).toBe('REVIEW_REQUIRED')
  })

  it('preserves same-call opt-out across gaps because v1 has no opt-in transition', () => {
    const audit = run([scoped('OPT_OUT'), { ...scoped('COLLECTION_ATTEMPT'), seq: 4 }], { complete: false })
    expect(audit.verdict).toBe('FAIL')
  })

  it('does not use a caller-provided source claim as authentication', () => {
    expect(auditCall(syntheticCall([verify, disclose])).verdict).toBe('REVIEW_REQUIRED')
    const audit = run([verify, disclose], {}, { exclude: [2] })
    expect(audit.findings.map(finding => finding.reasonCode)).toContain('STRUCTURED_EVENT_UNTRUSTED')
    expect(audit.verdict).toBe('REVIEW_REQUIRED')
  })

  it('rejects an attestation for a different canonical payload', () => {
    const call = syntheticCall([verify, disclose])
    const provenance = syntheticProvenance(call)
    expect(() => auditCall({ ...call, callId: 'changed' }, { provenance }))
      .toThrow('INVALID_PROVENANCE')
  })

  it('keeps confirmed findings visible after the review findings reach the cap', () => {
    const events = Array.from({ length: 60 }, () => message('AGENT_MESSAGE', 'Unclassified utterance.'))
    const audit = run([...events, disclose])
    expect(audit.verdict).toBe('FAIL')
    expect(audit.findingsTruncated).toBe(true)
    expect(audit.findings).toHaveLength(50)
    expect(audit.findings.map(finding => finding.policyId)).toContain('P01')
  })

  it('uses ordered references and redacts transcript and metadata', () => {
    const audit = run([scoped('VERIFICATION_REVOKED', 'private-scope'),
      scoped('SENSITIVE_DISCLOSURE', 'private-scope'), message('AGENT_MESSAGE', 'secret-value')])
    const finding = audit.findings.find(item => item.policyId === 'P01')
    expect(finding.eventSequences).toEqual([2, 3])
    expect(finding.evidence).toEqual([
      { seq: 2, type: 'VERIFICATION_REVOKED', detail: '[REDACTED]' },
      { seq: 3, type: 'SENSITIVE_DISCLOSURE', detail: '[REDACTED]' },
    ])
    expect(JSON.stringify(audit)).not.toMatch(/private-scope|secret-value|synthetic-gateway/)
  })
})

describe('event contract', () => {
  it.each([
    ['duplicate sequence', call => { call.events[1].seq = 1 }, 'INVALID_EVENT_SEQUENCE'],
    ['reversed sequence', call => { call.events.reverse() }, 'INVALID_EVENT_SEQUENCE'],
    ['unknown type', call => { call.events[1].type = 'UNKNOWN' }, 'INVALID_CALL_SCHEMA'],
    ['unrecognized property', call => { call.events[1].trusted = true }, 'INVALID_CALL_SCHEMA'],
    ['missing metadata', call => { delete call.events[1].metadata }, 'INVALID_CALL_SCHEMA'],
    ['invalid calendar date', call => { call.startedAt = '2026-02-30T00:00:00Z' }, 'INVALID_CALL_SCHEMA'],
    ['non-UTC timezone', call => { call.startedAt = '2026-01-01T00:00:00+01:00' }, 'INVALID_CALL_SCHEMA'],
    ['end before start', call => { call.endedAt = '2025-01-01T00:00:00Z' }, 'INVALID_CALL_TIMESTAMPS'],
    ['event outside call', call => { call.events[1].at = '2026-01-01T00:02:00Z' }, 'INVALID_EVENT_TIMESTAMP'],
    ['backward event clock', call => {
      call.events[0].at = '2026-01-01T00:00:30Z'
      call.events[1].at = '2026-01-01T00:00:20Z'
    }, 'INVALID_EVENT_TIMESTAMP'],
    ['too many events', call => { call.events = Array(limits.events + 1).fill(call.events[0]) }, 'EVENT_LIMIT_EXCEEDED'],
  ])('rejects %s', (_label, mutate, code) => {
    const call = syntheticCall([verify])
    mutate(call)
    expect(() => auditCall(call)).toThrow(code)
  })

  it('rejects oversized transcript and payload', () => {
    const large = message('AGENT_MESSAGE', 'é'.repeat(limits.text))
    expect(() => auditCall(syntheticCall([{ ...large, text: large.text + 'a' }]))).toThrow('INVALID_CALL_SCHEMA')
    const events = Array.from({ length: 40 }, () => large)
    expect(() => auditCall(syntheticCall(events))).toThrow('PAYLOAD_LIMIT_EXCEEDED')
  })

  it('routes a trusted early termination with later events to review', () => {
    const audit = run([{ type: 'CALL_ENDED' }, verify, disclose])
    expect(audit.verdict).toBe('REVIEW_REQUIRED')
    expect(audit.findings.map(finding => finding.reasonCode)).toContain('INVALID_CALL_BOUNDARY')
  })

  it('does not infer a missing prerequisite from a duplicate call boundary', () => {
    expect(run([disclose, { type: 'CALL_STARTED' }]).verdict).toBe('REVIEW_REQUIRED')
  })

  it('normalizes key order, language, and equivalent UTC timestamp encodings', () => {
    const first = syntheticCall([verify, disclose])
    const second = Object.fromEntries(Object.entries(first).reverse())
    second.events = second.events.map(event => Object.fromEntries(Object.entries(event).reverse()))
    second.language = 'EN'
    second.startedAt = '2026-01-01T00:00:00.000Z'
    expect(canonicalizeCall(second)).toEqual(canonicalizeCall(first))
    expect(auditCall(first, { provenance: syntheticProvenance(first) }))
      .toEqual(auditCall(second, { provenance: syntheticProvenance(second) }))
  })
})
