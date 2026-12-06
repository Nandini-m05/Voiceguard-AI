import { once } from 'node:events'
import { parseArgs } from 'node:util'
import { readDataset } from '../simulator/dataset.js'
import { evaluateDataset } from '../simulator/evaluate.js'
import { generateCalls } from '../simulator/generate.js'

const { positionals: [command], values } = parseArgs({
  allowPositionals: true,
  options: {
    split: { type: 'string', default: 'sample' },
    seed: { type: 'string', default: '41204' },
    count: { type: 'string' },
    category: { type: 'string' },
    diagnostics: { type: 'boolean' },
  },
})
const dataset = await readDataset(values.split)
if (command === 'evaluate') {
  const report = evaluateDataset(dataset, { includeDiagnostics: values.diagnostics })
  console.log(JSON.stringify(report, null, 2))
  if (report.gateFailures) process.exitCode = 1
} else if (command === 'simulate') {
  const parseNumber = value => /^\d+$/.test(value) ? Number(value) : Number.NaN
  const count = values.count === undefined ? undefined : parseNumber(values.count)
  for (const { call, copies } of generateCalls(dataset, {
    seed: parseNumber(values.seed), count, category: values.category,
  })) {
    // One backend submission per line. Copies have the same canonical input and call ID.
    for (let copy = 0; copy < copies; copy += 1) {
      if (!process.stdout.write(`${JSON.stringify(call)}\n`)) await once(process.stdout, 'drain')
    }
  }
} else {
  throw new Error('Choose simulate or evaluate')
}
