import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema'

const client = postgres(process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/ay_armory', {
  onnotice: () => {},
})
export const db = drizzle({ client, schema })

export * from './schema'
export { runMigrations } from './migrate'
