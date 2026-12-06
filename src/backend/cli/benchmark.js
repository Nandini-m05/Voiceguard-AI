import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { runCore } from '../benchmark/core.js'
import { runEndToEnd } from '../benchmark/end-to-end.js'

const { positionals: [mode], values } = parseArgs({
  allowPositionals: true,
  options: {
    count: { type: 'string', default: '1000' }, seed: { type: 'string', default: '20261204' },
    rate: { type: 'string', default: '0' }, concurrency: { type: 'string', default: '16' },
    'poll-ms': { type: 'string', default: '100' }, verify: { type: 'boolean', default: false },
    out: { type: 'string' },
  },
})
function integer(name, min, max) {
  const value = /^\d+$/.test(values[name]) ? Number(values[name]) : NaN
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new RangeError(`Invalid --${name}`)
  return value
}
const common = { count: integer('count', 1, 1000000), seed: integer('seed', 0, 0xffffffff) }
let report
try {
  if (mode === 'core') report = await runCore(common)
  else if (mode === 'e2e') report = await runEndToEnd({
    ...common, rate: integer('rate', 0, 250), concurrency: integer('concurrency', 1, 64),
    pollMs: integer('poll-ms', 20, 2000), verify: values.verify,
  }, {
    url: process.env.VG_BENCH_URL, agentId: process.env.VG_BENCH_AGENT,
    token: process.env.VG_BENCH_TOKEN ?? (process.env.VG_BENCH_TOKEN_FILE ?
      (await readFile(process.env.VG_BENCH_TOKEN_FILE, 'utf8')).trim() : undefined),
    dbUrl: process.env.VG_BENCH_DATABASE_URL,
  })
  else throw new RangeError('Choose core or e2e')
} catch (error) {
  // Avoid serializing response bodies, URLs with credentials, or raw validation inputs.
  console.error('Benchmark did not complete:', error.message)
  process.exitCode = 1
}
if (report) {
  const output = JSON.stringify(report, null, 2) + '\n'
  if (values.out) {
    await mkdir(dirname(values.out), { recursive: true })
    await writeFile(values.out, output, 'utf8')
  }
  process.stdout.write(output)
  if (!report.accepted) process.exitCode = 1
}
