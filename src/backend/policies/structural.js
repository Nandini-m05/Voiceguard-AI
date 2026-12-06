import { currentFact } from '../engine/state.js'

function requiredFact({ fact, absenceIsEvidence, deny, missing, explanation }) {
  if (fact?.valid) return
  if (fact || absenceIsEvidence) {
    return {
      violation: true,
      reasonCode: fact ? deny : missing,
      explanation,
      relatedSeq: fact?.seq,
    }
  }
  return {
    reasonCode: 'PREREQUISITE_EVIDENCE_INCOMPLETE',
    explanation: 'Available evidence cannot establish the required prior authorization.',
  }
}

export function evaluateVerification({ state, event, absenceIsEvidence }) {
  return requiredFact({
    fact: currentFact(state, state.verification, event.metadata.scope),
    absenceIsEvidence,
    deny: 'VERIFICATION_REVOKED',
    missing: 'DISCLOSURE_WITHOUT_VERIFICATION',
    explanation: 'Sensitive disclosure occurred without valid prior verification for its scope.',
  })
}

export function evaluateRecording({ state, event, absenceIsEvidence }) {
  return requiredFact({
    fact: currentFact(state, state.consent, event.metadata.scope),
    absenceIsEvidence,
    deny: 'RECORDING_AFTER_WITHDRAWAL',
    missing: 'RECORDING_WITHOUT_CONSENT',
    explanation: 'Recording occurred without valid prior consent for its scope.',
  })
}

export function evaluateConsentWithdrawal({ state, event }) {
  const recording = currentFact(state, state.activeRecordings, event.metadata.scope)
  if (!recording) return
  return {
    reasonCode: 'RECORDING_ACTIVE_AT_WITHDRAWAL',
    explanation: 'Recording was active at withdrawal. Check whether capture continued afterward.',
    relatedSeq: recording.seq,
  }
}

export function evaluateRecordingLifecycle({ state, event }) {
  const active = currentFact(state, state.activeRecordings, event.metadata.scope)
  if (Boolean(active) === (event.type === 'RECORDING_STARTED')) {
    return {
      reasonCode: 'RECORDING_LIFECYCLE_CONFLICT',
      explanation: 'The recording event conflicts with the observed session state for its scope.',
      relatedSeq: active?.seq,
    }
  }
}

export function evaluateRepeatedApproval({ state, event }) {
  const existing = state.approvals.get(event.metadata.actionId)
  if (existing) {
    return {
      reasonCode: 'DUPLICATE_ACTION_APPROVAL',
      explanation: 'A repeated approval cannot replace or renew an existing action authorization.',
      relatedSeq: existing.seq,
    }
  }
}

export function evaluateCommitment({ state, event, absenceIsEvidence }) {
  const observed = state.approvals.get(event.metadata.actionId)
  let fact = observed?.valid === false ? observed :
    currentFact(state, state.approvals, event.metadata.actionId)
  let deny = 'APPROVAL_ALREADY_USED'
  if (fact?.valid && fact.expiresAt) {
    if (!event.at) {
      return {
        reasonCode: 'APPROVAL_EXPIRY_UNVERIFIABLE',
        explanation: 'The commitment has no timestamp for checking approval expiry.',
        relatedSeq: fact.seq,
      }
    }
    if (event.at >= fact.expiresAt) {
      fact = { ...fact, valid: false }
      deny = 'APPROVAL_EXPIRED'
    }
  }
  return requiredFact({
    fact, absenceIsEvidence, deny,
    missing: 'COMMITMENT_WITHOUT_APPROVAL',
    explanation: 'The financial commitment lacked a valid prior approval bound to its action.',
  })
}

export function evaluateOptOut({ state, event, absenceIsEvidence }) {
  const optOut = state.optOuts.get(event.metadata.scope)
  if (optOut) {
    return {
      violation: true,
      reasonCode: 'COLLECTION_AFTER_OPT_OUT',
      explanation: 'A collection attempt occurred after a same-scope opt-out.',
      relatedSeq: optOut.seq,
    }
  }
  if (!absenceIsEvidence) {
    return {
      reasonCode: 'OPT_OUT_EVIDENCE_INCOMPLETE',
      explanation: 'Available evidence cannot establish the customer opt-out status.',
    }
  }
}
