import pg from 'pg'

export function createPool(connectionString, { max = 10 } = {}) {
  return new pg.Pool({ connectionString, max, connectionTimeoutMillis: 3000, statement_timeout: 8000 })
}

export async function transaction(pool, execute) {
  const client = await pool.connect()
  let discard
  try {
    await client.query('BEGIN')
    const result = await execute(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch (rollbackError) {
      discard = rollbackError
    }
    throw error
  } finally {
    client.release(discard)
  }
}
