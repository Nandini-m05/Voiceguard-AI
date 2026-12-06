import { readFile, readdir } from 'node:fs/promises'
import { sha256 } from '../engine/contract.js'
import { transaction } from './database.js'

const directory = new URL('../../../db/migrations/', import.meta.url)

export async function migrate(pool) {
  const files = (await readdir(directory)).filter(name => /^\d+_[a-z_]+\.sql$/.test(name)).sort()
  const migrations = await Promise.all(files.map(async name => {
    const sql = await readFile(new URL(name, directory), 'utf8')
    return { name, sql, checksum: sha256(sql.replace(/\r\n/g, '\n')) }
  }))
  await transaction(pool, async db => {
    await db.query('SELECT pg_advisory_xact_lock(71025021)')
    await db.query(`CREATE SCHEMA IF NOT EXISTS audit_private;
      CREATE TABLE IF NOT EXISTS audit_private.schema_migrations (
        name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
      )`)
    for (const { name, sql, checksum } of migrations) {
      const { rows: [applied] } = await db.query(
        'SELECT checksum FROM audit_private.schema_migrations WHERE name = $1', [name])
      if (applied && applied.checksum !== checksum) throw new Error(`Migration was modified: ${name}`)
      if (applied) continue
      await db.query(sql)
      await db.query('INSERT INTO audit_private.schema_migrations(name, checksum) VALUES ($1,$2)', [name, checksum])
    }
  })
}
