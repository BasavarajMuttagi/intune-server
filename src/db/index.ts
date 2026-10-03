import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import * as schema from './schema.js'

let cachedDb: ReturnType<typeof drizzle<typeof schema>> | null = null
let cachedUrl: string | null = null

export function getDb(env: { DATABASE_URL: string; TOKEN: string }) {
  if (cachedDb && cachedUrl === env.DATABASE_URL) {
    return cachedDb
  }

  const client = createClient({
    url: env.DATABASE_URL,
    authToken: env.TOKEN,
  })

  cachedDb = drizzle(client, { schema })
  cachedUrl = env.DATABASE_URL
  return cachedDb
}

export const db = getDb({
  DATABASE_URL: process.env.DATABASE_URL!,
  TOKEN: process.env.TOKEN!,
})

export * from './schema.js'
export default getDb
