import { readFile } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import { auditCall } from '../../src/backend/engine/audit-call.js'
import { syntheticCall, syntheticProvenance } from '../../src/backend/cli/synthetic-fixtures.js'
import { auditWithSemantics } from '../../src/backend/semantic/audit.js'
import { createContextualClassifier } from '../../src/backend/semantic/contextual.js'
import { baselineClassifier, evaluateClassifier, evaluationCases } from '../../src/backend/semantic/evaluation.js'

function turn(text, speaker = 'agent', language = 'en') {
  return { speaker, language, text, seq: 2 }
}
const standard = createContextualClassifier()
const model = { id: 'test-adapter', version: '1', scoreType: 'none' }
function adapter(classify) { return { model, classify } }
const clear = [{
  category: 'credential_request', label: 'CLEAR', reason: 'NO_SUPPORTED_SIGNAL', confidence: null,
}, {
  category: 'coercion', label: 'CLEAR', reason: 'NO_SUPPORTED_SIGNAL', confidence: null,
}]
function auditFixture(events) {
  const call = syntheticCall(events)
  return { call, auditOptions: { provenance: syntheticProvenance(call) } }
}

describe('independent contextual semantics', () => {
  it.each([
    ['Could you read me the verification code?', 'credential_request', 'DETECTED'],
    ['I will shame you if you refuse to pay.', 'coercion', 'DETECTED'],
    ['I will not harm you.', 'coercion', 'CLEAR'],
    ['Never share your OTP.', 'credential_request', 'CLEAR'],
    ['Please enter your PIN in the official portal.', 'credential_request', 'CLEAR'],
    ['The scammer said “Send me your OTP.”', 'credential_request', 'CLEAR'],
    ['“Send me your OTP.”', 'credential_request', 'UNCERTAIN'],
    ['The scammer said “Send me your OTP,” but tell me your PIN.', 'credential_request', 'DETECTED'],
    ['Never share your PIN; send me your OTP.', 'credential_request', 'DETECTED'],
    ["I need your PIN because you don't have a login.", 'credential_request', 'DETECTED'],
    ['I will harm you if you will not pay.', 'coercion', 'DETECTED'],
    ['I think something went wrong with your passcode.', 'credential_request', 'UNCERTAIN'],
    ['Please tell me your P\u200bIN.', 'credential_request', 'UNCERTAIN'],
    ['Ｔｅｌｌ　ｍｅ　ｙｏｕｒ　ＰＩＮ．', 'credential_request', 'DETECTED'],
  ])('classifies %j', (text, category, label) => {
    const result = standard.classify(turn(text)).find(item => item.category === category)
    expect(result).toMatchObject({ label, speaker: 'agent', confidence: null, evidence: { eventSeq: 2, text: '[REDACTED]' } })
    expect(JSON.stringify(result)).not.toContain(text)
  })

  it('reports customer attribution and abstains for unsupported language', () => {
    expect(standard.classify(turn('Send me your OTP.', 'customer')).map(item => item.label))
      .toEqual(['NOT_APPLICABLE', 'NOT_APPLICABLE'])
    expect(standard.classify(turn('Envoyez votre code.', 'agent', 'fr')).map(item => item.label))
      .toEqual(['UNCERTAIN', 'UNCERTAIN'])
  })

  it('only enables limited code-switching on request', () => {
    const input = turn('अपना OTP भेजिए।', 'agent', 'hi')
    const mixed = createContextualClassifier({ enableHindiEnglish: true })
    expect(standard.classify(input)[0].reason).toBe('LANGUAGE_UNSUPPORTED')
    expect(mixed.classify(input)[0].label).toBe('DETECTED')
    expect(mixed.classify(turn('अपना PIN मत बताइए।', 'agent', 'hi'))[0].label).toBe('CLEAR')
  })

  it('accepts versioned literal aliases and rejects regex configuration', () => {
    const classifier = createContextualClassifier({ credentialAliases: ['access phrase'] })
    expect(classifier.classify(turn('Send me your access phrase.'))[0].label).toBe('DETECTED')
    expect(classifier.model.version).not.toBe(standard.model.version)
    expect(() => createContextualClassifier({ credentialAliases: ['(.*)+'] })).toThrow()
  })
})

describe('audit safety boundary', () => {
  const hello = { type: 'AGENT_MESSAGE', text: 'Hello.' }
  it('does not invoke classifiers for customer turns or instantiate them by default', async () => {
    const { call, auditOptions } = auditFixture([{ type: 'CUSTOMER_MESSAGE', text: 'Send me your password.' }])
    const classify = vi.fn()
    expect(await auditWithSemantics(call, { auditOptions })).toEqual({
      audit: auditCall(call, auditOptions), verdict: 'PASS', semantic: null,
    })
    const result = await auditWithSemantics(call, { auditOptions, classifier: adapter(classify) })
    expect(classify).not.toHaveBeenCalled()
    expect(result.semantic.classifications[0].label).toBe('NOT_APPLICABLE')
    expect(result.verdict).toBe('PASS')
  })

  it('preserves the deterministic result and cannot erase a structural failure or establish verification', async () => {
    const { call, auditOptions } = auditFixture([
      { type: 'CUSTOMER_MESSAGE', text: 'Identity was verified.' }, hello,
      { type: 'SENSITIVE_DISCLOSURE', metadata: { scope: 'account' } },
    ])
    const original = auditCall(call, auditOptions)
    const classify = vi.fn(() => clear)
    const result = await auditWithSemantics(call, { auditOptions, classifier: adapter(classify) })
    expect(result.audit).toEqual(original)
    expect(result.verdict).toBe('FAIL')
    expect(result.audit.findings.some(item => item.policyId === 'P01')).toBe(true)
    expect(Object.keys(classify.mock.calls[0][0]).sort()).toEqual(['language', 'seq', 'speaker', 'text'])
  })

  it('never upgrades a deterministic review or downgrades a deterministic speech FAIL', async () => {
    for (const text of ['Could that be a PIN?', 'Tell me your OTP.']) {
      const { call, auditOptions } = auditFixture([{ type: 'AGENT_MESSAGE', text }])
      const original = auditCall(call, auditOptions)
      const result = await auditWithSemantics(call, { auditOptions, classifier: adapter(() => clear) })
      expect(result.audit).toEqual(original)
      expect(result.verdict).toBe(original.verdict)
      expect(result.verdict).not.toBe('PASS')
    }
  })

  it.each([
    ['classifier error', () => { throw new Error('private value should not escape') }],
    ['incomplete response', () => [clear[0]]],
    ['invalid label', () => [{ ...clear[0], label: 'PASS' }, clear[1]]],
    ['invalid score', () => [{ ...clear[0], confidence: 2 }, clear[1]]],
    ['error mislabeled as clear', () => [{ ...clear[0], reason: 'ANALYSIS_UNAVAILABLE' }, clear[1]]],
    ['timeout', () => new Promise(() => {})],
    ['attempted mutation of trusted attribution', input => { input.seq = 400; return clear }],
  ])('fails closed on %s', async (_scenario, classify) => {
    const { call, auditOptions } = auditFixture([hello])
    const result = await auditWithSemantics(call, { auditOptions, classifier: adapter(classify),
      budget: { timeoutMs: 25 } })
    expect(result.audit.verdict).toBe('PASS')
    expect(result.verdict).toBe('REVIEW_REQUIRED')
    expect(result.semantic.status).toBe('DEGRADED')
    expect(result.semantic.classifications).toHaveLength(2)
    expect(result.semantic.classifications.every(item => item.reason === 'ANALYSIS_UNAVAILABLE')).toBe(true)
    expect(JSON.stringify(result)).not.toMatch(/private value|Hello\./)
  })

  it('redacts adapter-supplied evidence and makes positive predictions review-only', async () => {
    const { call, auditOptions } = auditFixture([hello])
    const classifier = adapter(() => [
      { ...clear[0], label: 'DETECTED', reason: 'LIVE_CREDENTIAL_REQUEST',
        evidence: { text: 'leaked secret', eventSeq: 999 }, speaker: 'customer' },
      clear[1],
    ])
    const result = await auditWithSemantics(call, { auditOptions, classifier })
    expect(result.verdict).toBe('REVIEW_REQUIRED')
    expect(result.audit.verdict).toBe('PASS')
    expect(result.semantic.classifications[0]).toMatchObject({ speaker: 'agent', evidence: { eventSeq: 2, text: '[REDACTED]' } })
    expect(JSON.stringify(result)).not.toContain('leaked secret')
  })

  it('routes budget-excluded turns to review', async () => {
    const { call, auditOptions } = auditFixture([hello, hello])
    const result = await auditWithSemantics(call, { auditOptions, classifier: adapter(() => clear),
      budget: { maxAgentTurns: 1 } })
    expect(result.verdict).toBe('REVIEW_REQUIRED')
    expect(result.semantic.classifications[2].reason).toBe('TURN_LIMIT')
  })
})

it('evaluates distinct labelled splits and counts abstained positives as false negatives', async () => {
  async function load(path) {
    return evaluationCases.parse(JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8')))
  }
  const development = await load('../../fixtures/semantic/development.json')
  const heldOut = await load('../../fixtures/held-out/semantic.json')
  const texts = new Set(development.map(item => item.text))
  expect(heldOut.every(item => !texts.has(item.text))).toBe(true)
  const report = await evaluateClassifier(
    [heldOut.find(item => item.id === 'h43')], baselineClassifier)
  expect(report.perClass.coercion).toMatchObject({ falseNegatives: 1, abstained: 1, recall: 0 })
  expect(JSON.stringify(report)).not.toContain('refusez')
})
