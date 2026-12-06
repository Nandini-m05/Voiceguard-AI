import { canonicalizeCall } from '../engine/contract.js'

const integrationId = 'synthetic-gateway'

/** Build synthetic events and attest only the structured sequences from this fixture. */
export function syntheticCall(events, { callId = 'synthetic-call', complete = true } = {}) {
  const call = {
    callId,
    agentId: 'synthetic-agent',
    startedAt: '2026-01-01T00:00:00Z',
    endedAt: complete ? '2026-01-01T00:01:00Z' : null,
    language: 'en',
    events: [
      { type: 'CALL_STARTED' },
      ...events,
      ...(complete ? [{ type: 'CALL_ENDED' }] : []),
    ].map((event, index) => ({
      seq: index + 1,
      ...(event.type.endsWith('_MESSAGE') ? {} : { source: { integrationId } }),
      ...event,
    })),
  }
  return call
}

export function syntheticProvenance(call, { completeCoverage = true, exclude = [] } = {}) {
  return {
    inputHash: canonicalizeCall(call).inputHash,
    completeCoverage,
    events: call.events.filter(event => event.source && !exclude.includes(event.seq))
      .map(({ seq, source }) => ({ seq, integrationId: source.integrationId })),
  }
}
