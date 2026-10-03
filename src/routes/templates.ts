import { Hono } from 'hono'
import { getAuth } from '@clerk/hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import { db, templates, templateQuestions } from '../db/index.js'
import { eq, desc, asc } from 'drizzle-orm'
import { mastra } from '../mastra/index.js'

export const templatesRouter = new Hono()

const GenerateTemplateSchema = z.object({
  title: z.string().min(1, 'Title is required'),
  description: z.string().optional(),
  topics: z.array(z.string()).min(1, 'At least one topic is required'),
  referenceUrls: z.array(z.string().url()).optional().default([]),
  questionCount: z.number().int().min(3).max(30).default(10),
})

/**
 * POST /api/templates/generate
 * Trigger AI synthesis of custom mock interview questions and hidden target ballparks
 */
templatesRouter.post('/generate', async (c) => {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }

  const body = await c.req.json().catch(() => ({}))
  const parsed = GenerateTemplateSchema.safeParse(body)
  if (!parsed.success) {
    throw new HTTPException(400, { message: parsed.error.issues[0]?.message || 'Invalid input' })
  }

  const workflow = mastra.getWorkflow('templateGenerationWorkflow')
  if (!workflow) {
    throw new HTTPException(500, { message: 'Template generation workflow not configured' })
  }

  const execution = await workflow.createRun()
  const result = await execution.start({
    inputData: {
      userId: auth.userId,
      title: parsed.data.title,
      description: parsed.data.description,
      topics: parsed.data.topics,
      referenceUrls: parsed.data.referenceUrls,
      questionCount: parsed.data.questionCount,
    },
  })

  return c.json({
    success: true,
    data: (result as any).result || result,
  }, 201)
})

/**
 * GET /api/templates
 * List all templates created by the authenticated user
 */
templatesRouter.get('/', async (c) => {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }

  const list = await db
    .select()
    .from(templates)
    .where(eq(templates.userId, auth.userId))
    .orderBy(desc(templates.createdAt))

  return c.json({
    success: true,
    data: list,
  })
})

/**
 * GET /api/templates/:id
 * Retrieve template details and questions (Target Ballparks are kept strictly hidden)
 */
templatesRouter.get('/:id', async (c) => {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }

  const templateId = c.req.param('id')

  const [template] = await db
    .select()
    .from(templates)
    .where(eq(templates.id, templateId))

  if (!template) {
    throw new HTTPException(404, { message: 'Template not found' })
  }

  const questions = await db
    .select({
      id: templateQuestions.id,
      orderIndex: templateQuestions.orderIndex,
      questionText: templateQuestions.questionText,
      maxTimeSeconds: templateQuestions.maxTimeSeconds,
    })
    .from(templateQuestions)
    .where(eq(templateQuestions.templateId, templateId))
    .orderBy(asc(templateQuestions.orderIndex))

  return c.json({
    success: true,
    data: {
      ...template,
      questions, // Hidden target ballparks are safely excluded from client payload
    },
  })
})

/**
 * DELETE /api/templates/:id
 * Delete a template
 */
templatesRouter.delete('/:id', async (c) => {
  const auth = getAuth(c)
  if (!auth?.userId) {
    throw new HTTPException(401, { message: 'Unauthorized' })
  }

  const templateId = c.req.param('id')

  await db
    .delete(templates)
    .where(eq(templates.id, templateId))

  return c.json({
    success: true,
    message: 'Template deleted successfully',
  })
})
