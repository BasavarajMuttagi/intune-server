import { Hono } from 'hono'
import { getAuth } from '@clerk/hono'
import { HTTPException } from 'hono/http-exception'
import { db, evaluations, templates } from '../db/index.js'
import { eq, desc } from 'drizzle-orm'

export const evaluationsRouter = new Hono()

/**
 * GET /api/evaluations/session/:sessionId
 * Retrieve evaluation scorecard and breakdown for a specific interview session
 */
evaluationsRouter.get('/session/:sessionId', async (c) => {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }

  const sessionId = c.req.param('sessionId')

  const [evaluation] = await db
    .select()
    .from(evaluations)
    .where(eq(evaluations.sessionId, sessionId))

  if (!evaluation) {
    throw new HTTPException(404, { message: 'Evaluation report not found for this session' })
  }

  return c.json({
    success: true,
    data: evaluation,
  })
})

/**
 * GET /api/evaluations/template/:templateId/history
 * Retrieve all past attempts and scorecards for a template to compare candidate growth
 */
evaluationsRouter.get('/template/:templateId/history', async (c) => {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }

  const templateId = c.req.param('templateId')

  const list = await db
    .select()
    .from(evaluations)
    .where(eq(evaluations.templateId, templateId))
    .orderBy(desc(evaluations.createdAt))

  return c.json({
    success: true,
    data: list,
  })
})

/**
 * GET /api/evaluations/user/summary
 * Retrieve overall candidate performance stats across all completed mock interviews
 */
evaluationsRouter.get('/user/summary', async (c) => {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }

  const userEvaluations = await db
    .select()
    .from(evaluations)
    .where(eq(evaluations.userId, auth.userId))
    .orderBy(desc(evaluations.createdAt))

  if (userEvaluations.length === 0) {
    return c.json({
      success: true,
      data: {
        totalInterviewsCompleted: 0,
        averageOverallScore: 0,
        averageTechnicalScore: 0,
        averageCommunicationScore: 0,
        recentEvaluations: [],
      },
    })
  }

  const total = userEvaluations.length
  const avgOverall = Math.round(userEvaluations.reduce((acc, e) => acc + e.overallScore, 0) / total)
  const avgTechnical = Math.round(userEvaluations.reduce((acc, e) => acc + e.technicalScore, 0) / total)
  const avgComm = Math.round(userEvaluations.reduce((acc, e) => acc + e.communicationScore, 0) / total)

  return c.json({
    success: true,
    data: {
      totalInterviewsCompleted: total,
      averageOverallScore: avgOverall,
      averageTechnicalScore: avgTechnical,
      averageCommunicationScore: avgComm,
      recentEvaluations: userEvaluations.slice(0, 5),
    },
  })
})
