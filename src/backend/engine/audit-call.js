import { baselinePolicy } from '../policies/baseline.js'
import { evaluateEvent } from '../policies/dispatch.js'
import { AuditInputError, canonicalizeCall, sha256 } from './contract.js'
import { createEvidence } from './evidence.js'
import { resolveProvenance } from './provenance.js'
import { applyTransition, breakEvidence, initialState } from './state.js'

export { AuditInputError, canonicalizeCall }
export const engineVersion = '1.0.2'

function review(report, reasonCode, explanation, event) {
  report('P07', { reasonCode, explanation }, event)
}

/** Audit a parsed JSON call using separate, trusted adapter attestations. */
export function auditCall(input, { provenance, policyVersion = baselinePolicy.version, policy } = {}) {
  const maxFindings = policy?.maxFindings ?? baselinePolicy.maxFindings
  if ((policyVersion !== baselinePolicy.version && policy?.version !== policyVersion) ||
      (policy && (policy.version !== policyVersion || !Number.isInteger(maxFindings) ||
        maxFindings < 1 || maxFindings > baselinePolicy.maxFindings ||
        (policyVersion === baselinePolicy.version && maxFindings !== baselinePolicy.maxFindings)))) {
    throw new AuditInputError('UNKNOWN_POLICY_VERSION')
  }
  const { call, inputHash } = canonicalizeCall(input)
  const { completeCoverage, trusted } = resolveProvenance(call, inputHash, provenance)
  const provenanceHash = sha256(JSON.stringify([
    completeCoverage, call.events.filter(event => trusted.has(event.seq)).map(event => event.seq),
  ]))
  const identity = [inputHash, provenanceHash, policyVersion, engineVersion]
  const { report, result } = createEvidence(call, { ...baselinePolicy, maxFindings }, identity)
  const state = initialState()
  const first = call.events[0]
  const last = call.events.at(-1)
  const uniqueBoundaries = call.events.slice(1, -1).every(event =>
    event.type !== 'CALL_STARTED' && event.type !== 'CALL_ENDED')
  const boundaryTimestampConflicts = [first, last].filter(event => event?.at && (
    (event === first && event.type === 'CALL_STARTED' && event.at !== call.startedAt) ||
    (event === last && event.type === 'CALL_ENDED' && call.endedAt !== null && event.at !== call.endedAt)
  ))
  const completeBoundaries = first?.type === 'CALL_STARTED' && first.seq === 1 &&
    trusted.has(first.seq) && last?.type === 'CALL_ENDED' && trusted.has(last.seq) &&
    call.endedAt !== null && uniqueBoundaries && boundaryTimestampConflicts.length === 0
  if (!completeBoundaries) {
    review(report, 'CALL_BOUNDARIES_INCOMPLETE', 'Trusted opening and closing evidence is incomplete.')
  }
  if (!completeCoverage) {
    review(report, 'COVERAGE_UNATTESTED', 'The available event coverage has not been attested.')
  }
  for (const event of new Set(boundaryTimestampConflicts)) {
    review(report, 'CALL_BOUNDARY_TIMESTAMP_CONFLICT', 'The boundary timestamp conflicts with the call envelope.', event)
  }

  let previous = 0
  for (const event of call.events) {
    if (event.seq !== previous + 1) {
      breakEvidence(state)
      review(report, 'EVENT_GAP', 'One or more earlier event sequences are missing.', event)
    }
    previous = event.seq
    if (state.lifecycle === 'TERMINATED' || (event.type === 'CALL_STARTED' && event !== first)) {
      breakEvidence(state)
      review(report, 'INVALID_CALL_BOUNDARY', 'An event conflicts with the call lifecycle.', event)
    }

    const transcript = event.type === 'AGENT_MESSAGE' || event.type === 'CUSTOMER_MESSAGE'
    if (transcript) {
      evaluateEvent({ event, language: call.language }, report)
      continue
    }
    if (!trusted.has(event.seq)) {
      breakEvidence(state)
      review(report, 'STRUCTURED_EVENT_UNTRUSTED', 'The structured event lacks trusted provenance.', event)
      continue
    }

    const absenceIsEvidence = completeCoverage && completeBoundaries &&
      state.intactPrefix && state.lifecycle === 'ACTIVE'
    evaluateEvent({ state, event, absenceIsEvidence }, report)
    if (state.lifecycle !== 'TERMINATED') applyTransition(state, event)
  }
  return { inputHash, provenanceHash, policyVersion, engineVersion, ...result() }
}
