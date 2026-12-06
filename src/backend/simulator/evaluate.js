import { isDeepStrictEqual } from 'node:util'
import { AuditInputError, auditCall } from '../engine/audit-call.js'
import { syntheticProvenance } from '../cli/synthetic-fixtures.js'
import { materialize } from './generate.js'

export function auditFixture({ call, excludedSequences }) {
  try {
    const provenance = syntheticProvenance(call, { exclude: excludedSequences })
    const result = auditCall(call, { provenance })
    return {
      decision: result.verdict,
      confirmedPolicies: [...new Set(result.findings.filter(item => item.severity !== 'review')
        .map(item => item.policyId))].sort(),
      reasons: result.findings.map(item => item.reasonCode),
    }
  } catch (error) {
    if (!(error instanceof AuditInputError)) throw error
    return { decision: 'REJECTED', confirmedPolicies: [], reasons: [], errorCode: error.code }
  }
}

export function evaluateDataset(dataset, { includeDiagnostics = false } = {}) {
  const cases = dataset.scenarios.filter(scenario => includeDiagnostics || !scenario.diagnostic)
    .map(scenario => {
      const expected = dataset.labels.get(scenario.id)
      const observed = auditFixture(materialize(scenario))
      const matched = observed.decision === expected.expected &&
        observed.errorCode === expected.errorCode &&
        isDeepStrictEqual(observed.confirmedPolicies, expected.confirmedPolicies) &&
        (expected.requiredReasons ?? []).every(reason => observed.reasons.includes(reason))
      return { id: scenario.id, diagnostic: scenario.diagnostic === true, expected, observed, matched }
    })
  let truePositives = 0
  let falsePositives = 0
  let falseNegatives = 0
  for (const { expected, observed } of cases) {
    truePositives += expected.confirmedPolicies.filter(rule => observed.confirmedPolicies.includes(rule)).length
    falseNegatives += expected.confirmedPolicies.filter(rule => !observed.confirmedPolicies.includes(rule)).length
    falsePositives += observed.confirmedPolicies.filter(rule => !expected.confirmedPolicies.includes(rule)).length
  }
  const total = cases.length
  const reviewCount = cases.filter(item => item.observed.decision === 'REVIEW_REQUIRED').length
  const proportion = (n, d) => d === 0 ? null : n / d
  return {
    split: dataset.split,
    total,
    matched: cases.filter(item => item.matched).length,
    gateFailures: cases.filter(item => !item.diagnostic && !item.matched).length,
    reviewCount,
    reviewCoverage: proportion(reviewCount, total),
    truePositives, falsePositives, falseNegatives,
    precision: proportion(truePositives, truePositives + falsePositives),
    recall: proportion(truePositives, truePositives + falseNegatives),
    cases,
  }
}
