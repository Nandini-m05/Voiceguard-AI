export function initialState() {
  return {
    lifecycle: 'INITIAL',
    verification: new Map(),
    consent: new Map(),
    approvals: new Map(),
    optOuts: new Map(),
    activeRecordings: new Map(),
    evidenceEpoch: 0,
    intactPrefix: true,
  }
}

// An evidence break invalidates older state for future decisions.
export function breakEvidence(state) {
  state.intactPrefix = false
  state.evidenceEpoch += 1
}

export function currentFact(state, facts, key) {
  const fact = facts.get(key)
  return fact?.epoch === state.evidenceEpoch ? fact : undefined
}

export function applyTransition(state, event) {
  const { seq, type, metadata } = event
  const fact = { seq, epoch: state.evidenceEpoch }
  switch (type) {
    case 'CALL_STARTED':
      if (state.lifecycle === 'INITIAL') state.lifecycle = 'ACTIVE'
      break
    case 'CALL_ENDED':
      state.lifecycle = 'TERMINATED'
      break
    case 'IDENTITY_VERIFIED':
    case 'VERIFICATION_REVOKED':
      state.verification.set(metadata.scope, { ...fact, valid: type === 'IDENTITY_VERIFIED' })
      break
    case 'CONSENT_GRANTED':
    case 'CONSENT_WITHDRAWN':
      state.consent.set(metadata.scope, { ...fact, valid: type === 'CONSENT_GRANTED' })
      break
    case 'COMMITMENT_APPROVED':
      if (!state.approvals.has(metadata.actionId)) {
        state.approvals.set(metadata.actionId, { ...fact, valid: true, expiresAt: metadata.expiresAt })
      }
      break
    case 'FINANCIAL_COMMITMENT':
      if (currentFact(state, state.approvals, metadata.actionId)?.valid) {
        state.approvals.set(metadata.actionId, { ...fact, valid: false })
      }
      break
    case 'OPT_OUT':
      state.optOuts.set(metadata.scope, fact)
      break
    case 'RECORDING_STARTED':
      state.activeRecordings.set(metadata.scope, fact)
      break
    case 'RECORDING_STOPPED':
      state.activeRecordings.delete(metadata.scope)
      break
  }
}
