import 'dotenv/config'
import { clerkMiddleware } from '@clerk/hono'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
import { logger } from 'hono/logger'
import { MastraServer, type HonoBindings, type HonoVariables } from '@mastra/hono'
import { mastra } from './mastra/index.js'
import { templatesRouter } from './routes/templates.js'
import { sessionsRouter } from './routes/sessions.js'
import { evaluationsRouter } from './routes/evaluations.js'

const app = new Hono<{ Bindings: HonoBindings; Variables: HonoVariables }>()
const server = new MastraServer({ app, mastra })

await server.init()

// Global Middlewares
app.use('*', cors())
app.use('*', logger())
app.use('*', clerkMiddleware())

// Error Handling
app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return c.json({ error: err.message }, err.status)
  }
  console.error('Server error:', err)
  return c.json({ error: 'Internal server error' }, 500)
})

// Public Routes
app.get('/', (c) => {
  return c.json({
    message: 'Welcome to Intune Voice AI Interview Simulation Engine API',
    version: '1.0.0',
    status: 'online',
  })
})

app.get('/health', (c) => {
  return c.json({ status: 'ok', timestamp: new Date().toISOString() })
})

// Feature Routers
app.route('/api/templates', templatesRouter)
app.route('/api/sessions', sessionsRouter)
app.route('/api/evaluations', evaluationsRouter)

// 404 Handler
app.notFound((c) => c.json({ error: 'Endpoint not found' }, 404))

const port = Number(process.env.PORT!)

serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(`🚀 Intune Server is running on http://localhost:${info.port}`)
  }
)

export default app
