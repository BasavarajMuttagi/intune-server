import { Hono } from 'hono'
import { getAuth } from '@clerk/hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { db, templates, templateQuestions, interviewSessions, evaluations } from '../db/index.js'
import { eq, count, asc } from 'drizzle-orm'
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

  // 2. Query questions for template to pre-warm Redis state
  const rawQuestions = await db
    .select()
    .from(templateQuestions)
    .where(eq(templateQuestions.templateId, parsed.data.templateId))
    .orderBy(asc(templateQuestions.orderIndex))

  const cachedQuestions = rawQuestions.map((q) => ({
    id: q.id,
    orderIndex: q.orderIndex,
    questionText: q.questionText,
    targetBallpark: q.targetBallpark,
    maxTimeSeconds: q.maxTimeSeconds || 120,
  }))

  const totalQuestions = cachedQuestions.length || template.questionCount || 10
  const sessionId = crypto.randomUUID()
  const roomName = `room-${sessionId}`

  // 3. Ensure LiveKit room is created
  await createLiveKitRoom(roomName, {
    sessionId,
    templateId: template.id,
    userId: auth.userId,
  })

  // 4. Explicitly dispatch voice agent worker into room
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

  // 5. Generate candidate LiveKit participant token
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

  // 6. Save active session to Turso DB
  await db.insert(interviewSessions).values({
    id: sessionId,
    templateId: template.id,
    userId: auth.userId,
    status: 'active',
    livekitRoomName: roomName,
    currentQuestionIndex: 0,
    startedAt: new Date(),
  })

  // 7. Initialize active state in Upstash Redis (pre-warmed with questions & rubrics)
  await sessionCache.setSessionState(sessionId, {
    sessionId,
    templateId: template.id,
    templateTitle: template.title || 'Technical Assessment',
    userId: auth.userId,
    status: 'active',
    currentQuestionIndex: 0,
    currentQuestionStartedAt: Date.now(),
    totalQuestions,
    questions: cachedQuestions,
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
 * Retrieve live state of active interview session with active question details
 */
sessionsRouter.get('/:id', async (c) => {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }

  const sessionId = c.req.param('id')
  const cachedState = await sessionCache.getSessionState(sessionId)

  // Fetch DB session if cached state missing or for template reference
  let dbSession: any = null
  if (!cachedState) {
    const [found] = await db
      .select()
      .from(interviewSessions)
      .where(eq(interviewSessions.id, sessionId))

    if (!found) {
      throw new HTTPException(404, { message: 'Session not found' })
    }
    dbSession = found
  }

  const templateId = cachedState?.templateId || dbSession?.templateId
  const questions = templateId
    ? await db
        .select()
        .from(templateQuestions)
        .where(eq(templateQuestions.templateId, templateId))
        .orderBy(asc(templateQuestions.orderIndex))
    : []

  const currentQuestionIndex = cachedState?.currentQuestionIndex ?? dbSession?.currentQuestionIndex ?? 0
  const currentQuestion = questions[currentQuestionIndex] || null

  const baseData = cachedState || dbSession

  return c.json({
    success: true,
    data: {
      ...baseData,
      currentQuestionIndex,
      totalQuestions: questions.length || baseData.totalQuestions || 7,
      currentQuestion: currentQuestion
        ? {
            id: currentQuestion.id,
            orderIndex: currentQuestion.orderIndex,
            questionText: currentQuestion.questionText,
          }
        : null,
      questions: questions.map((q) => ({
        id: q.id,
        orderIndex: q.orderIndex,
        questionText: q.questionText,
      })),
    },
  })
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

  const [existingEval] = await db
    .select()
    .from(evaluations)
    .where(eq(evaluations.sessionId, sessionId))

  if (existingEval) {
    return c.json({
      success: true,
      message: 'Interview evaluation already completed',
      data: existingEval,
    })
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
