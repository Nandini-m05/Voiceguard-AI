import { expect, it } from 'vitest'
import { quality, timer } from '../../src/backend/benchmark/metrics.js'
import { createWorkload } from '../../src/backend/benchmark/workload.js'
import { auditCall } from '../../src/backend/engine/audit-call.js'
import { syntheticProvenance } from '../../src/backend/cli/synthetic-fixtures.js'

it('replays identical bounded benchmark inputs and independent labels for a given seed', async () => {
  const workload = await createWorkload({ count: 100, seed: 20261204 })
  const first = [...workload]
  expect([...workload]).toEqual(first)
  expect(new Set(first.map(item => item.call.callId)).size).toBe(first.length)
  for (const { call, expected } of first) {
    const result = auditCall(call, { provenance: syntheticProvenance(call) })
    expect(result.verdict).toBe(expected.expected)
  }
})

it('reports critical misses independently of verdict agreement and counts overpredictions', () => {
  const scores = quality()
  scores.record({ expected: 'FAIL', confirmedPolicies: ['P01', 'P03'] }, 'FAIL', ['P03', 'P04'])
  expect(scores.summary(1)).toMatchObject({ matched: 0, precision: 0.5, recall: 0.5,
    f1: 0.5, falsePositives: 1, falseNegatives: 1, criticalFalseNegatives: 1 })
})

it('records bounded-memory timing percentiles and rejects missing telemetry', () => {
  const timings = timer()
  expect(timings.summary()).toBeNull()
  for (const duration of [1, 2, 3, 4, 5]) timings.record(duration)
  expect(timings.summary()).toMatchObject({ count: 5, p50: expect.closeTo(3, 1), p99: expect.closeTo(5, 1) })
  expect(() => timings.record(null)).toThrow('Missing or invalid benchmark timing')
})
