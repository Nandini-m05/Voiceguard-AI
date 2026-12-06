import { AuditInputError } from './contract.js'

/**
 * Consume attestations supplied by an authenticated integration adapter.
 * This argument is internal and must never be populated from request JSON.
 */
export function resolveProvenance(call, inputHash, context) {
  if (context === undefined) return { completeCoverage: false, trusted: new Set() }
  if (context?.inputHash !== inputHash || typeof context.completeCoverage !== 'boolean' ||
      !Array.isArray(context.events) || context.events.length > call.events.length) {
    throw new AuditInputError('INVALID_PROVENANCE')
  }

  const events = new Map(call.events.map(event => [event.seq, event]))
  const trusted = new Set()
  for (const attestation of context.events) {
    const event = events.get(attestation?.seq)
    if (!event?.source || trusted.has(event.seq) ||
        event.source.integrationId !== attestation.integrationId) {
      throw new AuditInputError('INVALID_PROVENANCE')
    }
    trusted.add(event.seq)
  }
  return { completeCoverage: context.completeCoverage, trusted }
}
