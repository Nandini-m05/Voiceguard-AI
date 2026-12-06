import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { environment } from '../benchmark/metrics.js'

const args = ['compose', 'up', '--build', '--abort-on-container-exit', '--exit-code-from', 'evaluate', 'evaluate']
const start = performance.now()
const exitCode = await new Promise(resolve => {
  const child = spawn('docker', args, { stdio: 'inherit' })
  child.once('error', error => {
    console.error('Could not start Docker:', error.code)
    resolve(1)
  })
  child.once('close', code => resolve(code ?? 1))
})
const elapsedMs = performance.now() - start
const accepted = exitCode === 0 && elapsedMs <= 180000
const report = { command: ['docker', ...args].join(' '), elapsedMs, exitCode,
  environment: environment(), targetMs: 180000, accepted }
await mkdir('benchmark-output', { recursive: true })
await writeFile('benchmark-output/compose-timing.json', JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report))
if (!accepted) process.exitCode = 1
