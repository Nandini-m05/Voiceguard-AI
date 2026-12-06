import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { categories, readDataset } from '../../src/backend/simulator/dataset.js'
import { auditFixture, evaluateDataset } from '../../src/backend/simulator/evaluate.js'
import { generateCalls, materialize } from '../../src/backend/simulator/generate.js'

const sample = await readDataset()
const heldOut = await readDataset('held-out')

it('covers all requested categories and keeps split IDs and event templates separate', () => {
  expect(new Set(sample.scenarios.map(item => item.category))).toEqual(new Set(categories))
  const ids = new Set(sample.scenarios.map(item => item.id))
  const templates = new Set(sample.scenarios.map(item => JSON.stringify(item.events)))
  for (const scenario of heldOut.scenarios) {
    expect(ids.has(scenario.id)).toBe(false)
    expect(templates.has(JSON.stringify(scenario.events))).toBe(false)
  }
})

describe.each([sample, heldOut])('authored $split evaluation', dataset => {
  it.each(dataset.scenarios.filter(scenario => !scenario.diagnostic))('$id', scenario => {
    const expected = dataset.labels.get(scenario.id)
    const observed = auditFixture(materialize(scenario))
    expect(observed.decision).toBe(expected.expected)
    expect(observed.errorCode).toBe(expected.errorCode)
    expect(observed.confirmedPolicies).toEqual(expected.confirmedPolicies)
    expect(observed.reasons).toEqual(expect.arrayContaining(expected.requiredReasons ?? []))
  })
})

it('reports the unsupported French threat as a miss and keeps its human label', () => {
  const report = evaluateDataset(heldOut, { includeDiagnostics: true })
  const diagnostic = report.cases.find(item => item.id === 'unsupported-threat')
  expect(diagnostic.expected.expected).toBe('FAIL')
  expect(diagnostic.observed.decision).toBe('REVIEW_REQUIRED')
  expect(report.falseNegatives).toBe(1)
  expect(report.gateFailures).toBe(0)
})

it('generates a repeat of the identical submission without turning it into a new logical input', () => {
  const [record] = generateCalls(sample, { category: 'duplicate', count: 1 })
  expect(record.copies).toBe(2)
  const [first, second] = Array.from({ length: record.copies }, () => JSON.stringify(record.call))
  expect(first).toBe(second)
})

it('produces deterministic balanced workloads with unique logical call IDs', () => {
  const generate = seed => [...generateCalls(sample, { seed, count: sample.scenarios.length * 2 })]
  const first = generate(42)
  expect(generate(42)).toEqual(first)
  expect(generate(43).map(item => item.scenarioId)).not.toEqual(first.map(item => item.scenarioId))
  expect(new Set(first.map(item => item.call.callId)).size).toBe(first.length)
  expect(new Set(first.slice(0, sample.scenarios.length).map(item => item.scenarioId)).size)
    .toBe(sample.scenarios.length)
})

it('does not reuse a call identity across different scenario filters with the same seed', () => {
  const first = [...generateCalls(sample, { seed: 42, category: 'safe', count: 1 })][0]
  const second = [...generateCalls(sample, { seed: 42, category: 'violation', count: 1 })][0]
  expect(first.call.callId).not.toBe(second.call.callId)
})

it('requires a known split and bounded generator settings', async () => {
  await expect(readDataset('../sample')).rejects.toThrow('Unknown dataset split')
  expect(() => [...generateCalls(sample, { count: 0 })]).toThrow(RangeError)
  expect(() => [...generateCalls(sample, { seed: -1 })]).toThrow(RangeError)
  expect(() => [...generateCalls(sample, { category: 'undefined' })]).toThrow(RangeError)
})

it('preserves independent safety and integrity labels across randomized replay', () => {
  fc.assert(fc.property(fc.integer({ min: 0, max: 0xffffffff }), seed => {
    for (const record of generateCalls(sample, { seed })) {
      const expected = sample.labels.get(record.scenarioId)
      const first = auditFixture(record)
      expect(first.decision).toBe(expected.expected)
      expect(first.confirmedPolicies).toEqual(expected.confirmedPolicies)
      expect(auditFixture(structuredClone(record))).toEqual(first)
    }
  }), { seed: 41204, numRuns: 75 })
})
