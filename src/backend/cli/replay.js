import { readFile } from 'node:fs/promises'
import { auditCall } from '../engine/audit-call.js'
import { syntheticCall, syntheticProvenance } from './synthetic-fixtures.js'

const sample = new URL('../../../fixtures/sample/calls.json', import.meta.url)
const fixtures = JSON.parse(await readFile(sample, 'utf8'))
const results = fixtures.map(({ name, expected, events, complete }) => {
  const call = syntheticCall(events, { callId: name, complete })
  const audit = auditCall(call, { provenance: syntheticProvenance(call) })
  if (audit.verdict !== expected) process.exitCode = 1
  return { fixture: name, expected, ...audit }
})
console.log(JSON.stringify(results, null, 2))
