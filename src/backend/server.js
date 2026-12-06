import { readConfig } from './api/config.js'
import { createApp } from './api/app.js'
import { createPool } from './db/database.js'
import { createJobRepository } from './repositories/jobs.js'
import { runWorker } from './worker/worker.js'

const logger = event => console.log(JSON.stringify(event))
const config = readConfig()
const pool = createPool(config.databaseUrl, { max: config.databasePoolMax })
pool.on('error', () => logger({ event: 'database_idle_client_error' }))
const app = createApp({ pool, config, logger })
const controller = new AbortController()
const server = app.listen(config.port, config.host, () => {
  logger({ event: 'server_started', host: config.host, port: config.port })
})
const repository = createJobRepository(pool)
const workers = Array.from({ length: config.workers }, () =>
  runWorker(repository, config.worker, { signal: controller.signal, logger }))
async function stop() {
  if (controller.signal.aborted) return
  controller.abort()
  await Promise.all([new Promise(resolve => server.close(resolve)), ...workers])
  await pool.end()
}
server.on('error', () => {
  logger({ event: 'server_listen_failed' })
  process.exitCode = 1
  void stop()
})
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
