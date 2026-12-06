import { sha256 } from './contract.js'

export function createEvidence(call, policy, auditIdentity) {
  const bySequence = new Map(call.events.map(event => [event.seq, event]))
  const violations = []
  const reviews = []

  function report(policyId, outcome, event) {
    const eventSequences = [outcome.relatedSeq, event?.seq]
      .filter(seq => seq !== undefined)
      .sort((left, right) => left - right)
    const { reasonCode } = outcome
    const target = outcome.violation ? violations : reviews
    target.push({
      findingId: sha256(JSON.stringify([auditIdentity, policyId, reasonCode, eventSequences])),
      policyId,
      severity: outcome.violation ? policy.rules[policyId].severity : 'review',
      eventSequences,
      reasonCode,
      explanation: outcome.explanation,
      evidence: eventSequences.map(seq => {
        const referenced = bySequence.get(seq)
        return { seq, type: referenced.type, detail: '[REDACTED]' }
      }),
    })
  }

  function result() {
    const count = violations.length + reviews.length
    const findings = [...violations, ...reviews].slice(0, policy.maxFindings)
    findings.sort((left, right) =>
      (left.eventSequences.at(-1) ?? 0) - (right.eventSequences.at(-1) ?? 0) ||
      Number(left.policyId.slice(1)) - Number(right.policyId.slice(1)))
    const verdict = violations.length > 0 ? 'FAIL' : count > 0 ? 'REVIEW_REQUIRED' : 'PASS'
    return { verdict, findings, findingCount: count, findingsTruncated: count > findings.length }
  }

  return { report, result }
}
