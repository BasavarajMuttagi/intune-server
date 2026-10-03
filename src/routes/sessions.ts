import { Hono } from 'hono'
import { getAuth } from '@clerk/hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { db, templates, templateQuestions, interviewSessions } from '../db/index.js'
import { eq, count } from 'drizzle-orm'
import { createLiveKitToken, createLiveKitRoom, dispatchAgentToRoom } from '../lib/livekit.js'
import { sessionCache } from '../lib/redis.js'
import { mastra } from '../mastra/index.js'

export const sessionsRouter = new Hono()

const StartSessionSchema = z.object({
  templateId: z.string().min(1, 'templateId is required'),
})

/**
 * POST /api/sessions/start
 * Initializes interview session, creates LiveKit room, issues token, and primes Redis state
 */
sessionsRouter.post('/start', async (c) => {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }

  const body = await c.req.json().catch(() => ({}))
  const parsed = StartSessionSchema.safeParse(body)
  if (!parsed.success) {
    throw new HTTPException(400, { message: parsed.error.issues[0]?.message || 'Invalid input' })
  }

  // 1. Verify template exists
  const [template] = await db
    .select()
    .from(templates)
    .where(eq(templates.id, parsed.data.templateId))

  if (!template) {
    throw new HTTPException(404, { message: 'Template not found' })
  }

  const [questionCountResult] = await db
    .select({ value: count() })
    .from(templateQuestions)
    .where(eq(templateQuestions.templateId, parsed.data.templateId))

  const totalQuestions = questionCountResult?.value || template.questionCount || 10
  const sessionId = crypto.randomUUID()
  const roomName = `room-${sessionId}`

  // 2. Ensure LiveKit room is created
  await createLiveKitRoom(roomName, {
    sessionId,
    templateId: template.id,
    userId: auth.userId,
  })

  // 3. Explicitly dispatch voice agent worker into room
  await dispatchAgentToRoom({
    roomName,
    agentName: 'interview-agent',
    agentId: 'interviewer',
    resourceId: auth.userId,
    requestContext: {
      sessionId,
      templateId: template.id,
    },
  })

  // 4. Generate candidate LiveKit participant token
  const token = await createLiveKitToken({
    roomName,
    participantIdentity: auth.userId,
    participantName: `Candidate-${auth.userId.slice(-4)}`,
    agentName: 'interview-agent',
    metadata: {
      sessionId,
      templateId: template.id,
      agentId: 'interviewer',
    },
  })

  // 4. Save active session to Turso DB
  await db.insert(interviewSessions).values({
    id: sessionId,
    templateId: template.id,
    userId: auth.userId,
    status: 'active',
    livekitRoomName: roomName,
    currentQuestionIndex: 0,
    startedAt: new Date(),
  })

  // 5. Initialize active state in Upstash Redis
  await sessionCache.setSessionState(sessionId, {
    sessionId,
    templateId: template.id,
    userId: auth.userId,
    status: 'active',
    currentQuestionIndex: 0,
    currentQuestionStartedAt: Date.now(),
    totalQuestions,
    pauseCount: 0,
    lastHeartbeatAt: Date.now(),
  })

  const serverUrl = process.env.LIVEKIT_URL!

  return c.json({
    success: true,
    data: {
      sessionId,
      roomName,
      serverUrl,
      token,
      totalQuestions,
      estimatedDurationMinutes: template.estimatedDurationMinutes,
    },
  }, 201)
})

/**
 * GET /api/sessions/:id
 * Retrieve live state of active interview session
 */
sessionsRouter.get('/:id', async (c) => {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }

  const sessionId = c.req.param('id')
  const cachedState = await sessionCache.getSessionState(sessionId)

  if (cachedState) {
    return c.json({ success: true, data: cachedState })
  }

  // Fallback to Turso DB
  const [dbSession] = await db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.id, sessionId))

  if (!dbSession) {
    throw new HTTPException(404, { message: 'Session not found' })
  }

  return c.json({ success: true, data: dbSession })
})

/**
 * POST /api/sessions/:id/pause
 * Pause session state
 */
sessionsRouter.post('/:id/pause', async (c) => {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }

  const sessionId = c.req.param('id')
  const state = await sessionCache.getSessionState(sessionId)
  if (!state) {
    throw new HTTPException(404, { message: 'Active session not found' })
  }

  state.status = 'paused'
  state.pauseCount += 1
  await sessionCache.setSessionState(sessionId, state)

  return c.json({ success: true, message: 'Session paused' })
})

/**
 * POST /api/sessions/:id/resume
 * Resume session state
 */
sessionsRouter.post('/:id/resume', async (c) => {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }

  const sessionId = c.req.param('id')
  const state = await sessionCache.getSessionState(sessionId)
  if (!state) {
    throw new HTTPException(404, { message: 'Active session not found' })
  }

  state.status = 'active'
  state.currentQuestionStartedAt = Date.now() // reset question timer on resume
  await sessionCache.setSessionState(sessionId, state)

  return c.json({ success: true, message: 'Session resumed', currentQuestionIndex: state.currentQuestionIndex })
})

/**
 * POST /api/sessions/:id/heartbeat
 * Keep-alive ping from candidate client
 */
sessionsRouter.post('/:id/heartbeat', async (c) => {
  const sessionId = c.req.param('id')
  await sessionCache.recordHeartbeat(sessionId)
  return c.json({ success: true, timestamp: Date.now() })
})

/**
 * POST /api/sessions/:id/end
 * End interview session and trigger post-session evaluation workflow
 */
sessionsRouter.post('/:id/end', async (c) => {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }

  const sessionId = c.req.param('id')

  const [session] = await db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.id, sessionId))

  if (!session) {
    throw new HTTPException(404, { message: 'Session not found' })
  }

  const workflow = mastra.getWorkflow('interviewEvaluationWorkflow')
  if (!workflow) {
    throw new HTTPException(500, { message: 'Evaluation workflow not configured' })
  }

  const execution = await workflow.createRun()
  const result = await execution.start({
    inputData: {
      sessionId: session.id,
      userId: auth.userId,
      templateId: session.templateId,
    },
  })

  return c.json({
    success: true,
    message: 'Interview concluded and evaluated successfully',
    data: (result as any).result || result,
  })
})
