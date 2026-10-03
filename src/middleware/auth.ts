import { getAuth } from '@clerk/hono'
import type { Context, Next } from 'hono'
import { HTTPException } from 'hono/http-exception'

/**
 * Middleware that ensures a request is authenticated via Clerk.
 * Throws 401 HTTPException if no authenticated userId is found.
 */
export async function requireAuth(c: Context, next: Next) {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }
  await next()
}
