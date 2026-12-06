import fc from 'fast-check'
import { expect, it } from 'vitest'
import { auditCall } from '../../src/backend/engine/audit-call.js'
import { syntheticCall, syntheticProvenance } from '../../src/backend/cli/synthetic-fixtures.js'

const scope = 'account'
const message = text => ({ type: 'CUSTOMER_MESSAGE', text: text || ' ' })
const metadata = { scope }
const verify = { type: 'IDENTITY_VERIFIED', metadata }
const revoke = { type: 'VERIFICATION_REVOKED', metadata }
const disclose = { type: 'SENSITIVE_DISCLOSURE', metadata }

function audit(events, options) {
  const call = syntheticCall(events, options)
  return auditCall(call, { provenance: syntheticProvenance(call) })
}

const unrelatedSpeech = fc.array(fc.string({ maxLength: 80 }), { maxLength: 20 })
const config = { seed: 41204, numRuns: 150 }

it('produces identical verdicts, finding IDs, evidence and order on replay', () => {
  fc.assert(fc.property(unrelatedSpeech, fc.boolean(), (speech, complete) => {
    const events = [verify, ...speech.map(message), revoke, disclose]
    const first = audit(events, { complete })
    const second = audit(structuredClone(events), { complete })
    expect(JSON.stringify(first)).toBe(JSON.stringify(second))
  }), config)
})

it('never lets transcript content or later verification cure confirmed disclosure', () => {
  fc.assert(fc.property(unrelatedSpeech, (speech) => {
    const auditResult = audit([...speech.map(message), disclose, verify])
    expect(auditResult.verdict).toBe('FAIL')
    expect(auditResult.findings.find(finding => finding.policyId === 'P01')?.reasonCode)
      .toBe('DISCLOSURE_WITHOUT_VERIFICATION')
  }), config)
})

it('never lets later approval cure a commitment even when other actions are approved', () => {
  const actionId = fc.stringMatching(/^[a-z][a-z0-9]{0,10}$/)
  fc.assert(fc.property(fc.uniqueArray(actionId, { minLength: 2, maxLength: 8 }), ids => {
    const events = ids.flatMap((id, index) => {
      const approval = { type: 'COMMITMENT_APPROVED', metadata: { actionId: id } }
      const commitment = { type: 'FINANCIAL_COMMITMENT', metadata: { actionId: id } }
      return index === 0 ? [commitment, approval] : [approval, commitment]
    })
    const result = audit(events)
    expect(result.verdict).toBe('FAIL')
    expect(result.findings.filter(finding => finding.policyId === 'P05')).toHaveLength(1)
  }), config)
})
