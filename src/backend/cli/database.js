import { identifier } from '../api/config.js'
import { createPool } from '../db/database.js'
import { migrate } from '../db/migrate.js'

const [command, agent, integration] = process.argv.slice(2)
const connection = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL
if (!connection) throw new Error('Set MIGRATION_DATABASE_URL or DATABASE_URL')
const pool = createPool(connection)
try {
  if (command === 'migrate') {
    await migrate(pool)
    console.log('Migrations applied.')
  } else if (command === 'agent') {
    const values = [identifier.parse(agent), identifier.parse(integration)]
    const { rowCount } = await pool.query(
      `INSERT INTO audit_private.agents(id, integration_id) VALUES ($1, $2)
       ON CONFLICT (id) DO NOTHING`, values)
    if (!rowCount) {
      const check = await pool.query('SELECT id FROM audit_private.agents WHERE id = $1 AND integration_id = $2', values)
      if (!check.rowCount) throw new Error('Agent already belongs to a different integration')
    }
    console.log('Agent registered.')
  } else {
    throw new Error('Use migrate or agent <agent-id> <integration-id>')
  }
} finally {
  await pool.end()
}
