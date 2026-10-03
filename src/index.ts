import 'dotenv/config'
import { clerkMiddleware, getAuth } from '@clerk/hono'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
import { logger } from 'hono/logger'
import { MastraServer, type HonoBindings, type HonoVariables } from '@mastra/hono'
import { mastra } from './mastra/index.js'

const app = new Hono<{ Bindings: HonoBindings; Variables: HonoVariables }>()
const server = new MastraServer({ app, mastra })

await server.init()


// Global Middleware
app.use('*', cors())
app.use('*', logger())
app.use('*', clerkMiddleware())

// Error Handling (matches file-sense-worker pattern)
app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json({ error: err.message }, err.status)
  }
  console.error('Server error:', err)
  return c.json({ error: 'Internal server error' }, 500)
})

// Public Routes
app.get('/', (c) => {
  return c.json({ message: 'Welcome to Intune Server API' })
})

app.get('/health', (c) => {
  return c.json({ status: 'ok', timestamp: new Date().toISOString() })
})

// Protected Route Example
app.get('/protected', (c) => {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }

  return c.json({
    message: 'Authenticated successfully',
    userId: auth.userId,
    sessionId: auth.sessionId,
  })
})

// 404 Handler
app.notFound((c) => c.json({ error: 'Not found' }, 404))

const port = Number(process.env.PORT) || 3000

serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(`Server is running on http://localhost:${info.port}`)
  }
)

export default app
