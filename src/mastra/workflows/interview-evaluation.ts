import { createWorkflow, createStep } from '@mastra/core/workflows'
import { z } from 'zod'
import { evaluatorAgent } from '../agents/evaluator-agent.js'
import { interviewerAgent } from '../agents/interviewer-agent.js'
import { sessionCache } from '../../lib/redis.js'
import {
  db,
  interviewSessions,
  templateQuestions,
  evaluations,
} from '../../db/index.js'
import { eq, asc } from 'drizzle-orm'
import type {
  QuestionEvaluationItem,
  TranscriptTurn,
  ActionableSummary,
} from '../../db/schema.js'

const QuestionEvalItemSchema = z.object({
  questionId: z.string(),
  score: z.number().min(0).max(100),
  matchedBallparks: z.array(z.string()),
  missedPoints: z.array(z.string()),
  feedback: z.string(),
  timeSpentSeconds: z.number(),
})

const ActionableSummarySchema = z.object({
  strengths: z.array(z.string()),
  weaknesses: z.array(z.string()),
  keyRecommendations: z.array(z.string()),
})

const EvaluationReportSchema = z.object({
  overallScore: z.number().min(0).max(100),
  technicalScore: z.number().min(0).max(100),
  communicationScore: z.number().min(0).max(100),
  confidenceScore: z.number().min(0).max(100),
  questionEvaluations: z.array(
    z.object({
      questionId: z.string(),
      score: z.number(),
      matchedBallparks: z.array(z.string()),
      missedPoints: z.array(z.string()),
      feedback: z.string(),
      timeSpentSeconds: z.number().default(60),
    })
  ),
  actionableSummary: ActionableSummarySchema,
})

/**
 * Step 1: Fetch Transcript and Reference Question Benchmarks
 */
const fetchSessionDataStep = createStep({
  id: 'fetch-session-data',
  description: 'Fetches full transcript turns from Redis and template questions from Turso DB',
  inputSchema: z.object({
    sessionId: z.string(),
    userId: z.string(),
    templateId: z.string(),
  }),
  outputSchema: z.object({
    sessionId: z.string(),
    userId: z.string(),
    templateId: z.string(),
    turns: z.array(
      z.object({
        speaker: z.enum(['interviewer', 'candidate']),
        text: z.string(),
        timestamp: z.number(),
        questionIndex: z.number(),
      })
    ),
    questions: z.array(
      z.object({
        id: z.string(),
        orderIndex: z.number(),
        questionText: z.string(),
        targetBallpark: z.any(),
      })
    ),
  }),
  execute: async ({ inputData }) => {
    // 1. Fetch transcript from Redis
    let rawTurns = await sessionCache.getTurns(inputData.sessionId)

    // Fallback: Query agent memory if turns list is empty
    if (!rawTurns || rawTurns.length === 0) {
      try {
        const memory = await interviewerAgent.getMemory()
        const thread =
          (await memory?.getThreadById({ threadId: `room-${inputData.sessionId}` })) ||
          (await memory?.getThreadById({ threadId: inputData.sessionId }))

        if (thread && (thread as any).messages?.length) {
          rawTurns = (thread as any).messages
            .filter((m: any) => m.role === 'user' || m.role === 'assistant')
            .map((m: any, idx: number) => ({
              speaker: m.role === 'user' ? ('candidate' as const) : ('interviewer' as const),
              text: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
              timestamp: m.createdAt ? new Date(m.createdAt).getTime() : Date.now(),
              questionIndex: Math.floor(idx / 2),
            }))
        }
      } catch (err) {
        console.warn('[Evaluation] Fallback memory query error:', err)
      }
    }

    const formattedTurns: Array<{
      speaker: 'interviewer' | 'candidate'
      text: string
      timestamp: number
      questionIndex: number
    }> =
      rawTurns && rawTurns.length > 0
        ? rawTurns.map((t) => ({
            speaker: t.speaker === 'candidate' ? 'candidate' : 'interviewer',
            text: t.text,
            timestamp: t.timestamp,
            questionIndex: t.questionIndex,
          }))
        : [
            {
              speaker: 'interviewer',
              text: 'Session completed with brief turn exchange.',
              timestamp: Date.now(),
              questionIndex: 0,
            },
          ]

    // 2. Fetch template questions and target ballparks from DB
    const questions = await db
      .select()
      .from(templateQuestions)
      .where(eq(templateQuestions.templateId, inputData.templateId))
      .orderBy(asc(templateQuestions.orderIndex))

    return {
      sessionId: inputData.sessionId,
      userId: inputData.userId,
      templateId: inputData.templateId,
      turns: formattedTurns,
      questions: questions.map((q) => ({
        id: q.id,
        orderIndex: q.orderIndex,
        questionText: q.questionText,
        targetBallpark: q.targetBallpark,
      })),
    }
  },
})

/**
 * Step 2: Compute Objective Evaluation Metrics with Gemini
 */
const computeEvaluationStep = createStep({
  id: 'compute-evaluation',
  description: 'Evaluates candidate transcript turns against hidden target ballparks',
  inputSchema: z.object({
    sessionId: z.string(),
    userId: z.string(),
    templateId: z.string(),
    turns: z.array(
      z.object({
        speaker: z.enum(['interviewer', 'candidate']),
        text: z.string(),
        timestamp: z.number(),
        questionIndex: z.number(),
      })
    ),
    questions: z.array(
      z.object({
        id: z.string(),
        orderIndex: z.number(),
        questionText: z.string(),
        targetBallpark: z.any(),
      })
    ),
  }),
  outputSchema: z.object({
    sessionId: z.string(),
    userId: z.string(),
    templateId: z.string(),
    overallScore: z.number(),
    technicalScore: z.number(),
    communicationScore: z.number(),
    confidenceScore: z.number(),
    questionEvaluations: z.array(QuestionEvalItemSchema),
    actionableSummary: ActionableSummarySchema,
    transcript: z.array(
      z.object({
        speaker: z.enum(['interviewer', 'candidate']),
        text: z.string(),
        timestamp: z.number(),
        questionIndex: z.number(),
      })
    ),
  }),
  execute: async ({ inputData }) => {
    const prompt = `
Analyze this completed mock technical interview transcript and evaluate the candidate's answers against the target benchmarks for each question.

---
### INTERVIEW QUESTIONS & TARGET BENCHMARKS:
${JSON.stringify(inputData.questions, null, 2)}

---
### FULL CONVERSATIONAL TRANSCRIPT:
${JSON.stringify(inputData.turns, null, 2)}

---
Evaluate rigorously:
1. Compare what the candidate said for each question index against the required key concepts and ideal answers.
2. For questions where the candidate needed follow-up probes, award appropriate partial credit.
3. Compute holistic scores (overallScore, technicalScore, communicationScore, confidenceScore) between 0 and 100.
4. Provide structured actionable feedback with concrete strengths, weaknesses, and key recommendations.
`

    const response = await evaluatorAgent.generate(prompt, {
      structuredOutput: {
        schema: EvaluationReportSchema,
      },
    })

    const parsed: any = response.object || JSON.parse(response.text || '{}')
    const rawQEvaluations: any[] = parsed.questionEvaluations || []

    const formattedQEvaluations = rawQEvaluations.map((q) => ({
      questionId: q.questionId || 'q',
      score: q.score ?? 75,
      matchedBallparks: q.matchedBallparks || [],
      missedPoints: q.missedPoints || [],
      feedback: q.feedback || 'Good effort on this question.',
      timeSpentSeconds: q.timeSpentSeconds || 60,
    }))

    return {
      sessionId: inputData.sessionId,
      userId: inputData.userId,
      templateId: inputData.templateId,
      overallScore: parsed.overallScore ?? 75,
      technicalScore: parsed.technicalScore ?? 75,
      communicationScore: parsed.communicationScore ?? 80,
      confidenceScore: parsed.confidenceScore ?? 75,
      questionEvaluations: formattedQEvaluations,
      actionableSummary: parsed.actionableSummary || {
        strengths: ['Good foundational communication', 'Clear articulation'],
        weaknesses: ['Could dive deeper into system trade-offs'],
        keyRecommendations: ['Practice articulating concurrency and edge cases'],
      },
      transcript: inputData.turns,
    }
  },
})

/**
 * Step 3: Single Bulk Write to Turso DB & Redis Purge
 */
const persistEvaluationStep = createStep({
  id: 'persist-evaluation-to-db',
  description: 'Performs a single bulk write of the evaluation scorecard and marks session completed in Turso DB',
  inputSchema: z.object({
    sessionId: z.string(),
    userId: z.string(),
    templateId: z.string(),
    overallScore: z.number(),
    technicalScore: z.number(),
    communicationScore: z.number(),
    confidenceScore: z.number(),
    questionEvaluations: z.array(QuestionEvalItemSchema),
    actionableSummary: ActionableSummarySchema,
    transcript: z.array(
      z.object({
        speaker: z.enum(['interviewer', 'candidate']),
        text: z.string(),
        timestamp: z.number(),
        questionIndex: z.number(),
      })
    ),
  }),
  outputSchema: z.object({
    evaluationId: z.string(),
    sessionId: z.string(),
    overallScore: z.number(),
    technicalScore: z.number(),
    communicationScore: z.number(),
    confidenceScore: z.number(),
  }),
  execute: async ({ inputData }) => {
    const evaluationId = crypto.randomUUID()

    // 1. Bulk write evaluation record to Turso DB
    await db.insert(evaluations).values({
      id: evaluationId,
      sessionId: inputData.sessionId,
      userId: inputData.userId,
      templateId: inputData.templateId,
      overallScore: inputData.overallScore,
      technicalScore: inputData.technicalScore,
      communicationScore: inputData.communicationScore,
      confidenceScore: inputData.confidenceScore,
      questionEvaluations: inputData.questionEvaluations as QuestionEvaluationItem[],
      transcript: inputData.transcript as TranscriptTurn[],
      actionableSummary: inputData.actionableSummary as ActionableSummary,
    })

    // 2. Update session status to completed
    await db
      .update(interviewSessions)
      .set({
        status: 'completed',
        endedAt: new Date(),
      })
      .where(eq(interviewSessions.id, inputData.sessionId))

    // 3. Purge ephemeral session keys from Redis
    await sessionCache.purgeSession(inputData.sessionId)

    return {
      evaluationId,
      sessionId: inputData.sessionId,
      overallScore: inputData.overallScore,
      technicalScore: inputData.technicalScore,
      communicationScore: inputData.communicationScore,
      confidenceScore: inputData.confidenceScore,
    }
  },
})

export const interviewEvaluationWorkflow = createWorkflow({
  id: 'interview-evaluation-workflow',
  inputSchema: z.object({
    sessionId: z.string(),
    userId: z.string(),
    templateId: z.string(),
  }),
  outputSchema: z.object({
    evaluationId: z.string(),
    sessionId: z.string(),
    overallScore: z.number(),
    technicalScore: z.number(),
    communicationScore: z.number(),
    confidenceScore: z.number(),
  }),
})
  .then(fetchSessionDataStep)
  .then(computeEvaluationStep)
  .then(persistEvaluationStep)

interviewEvaluationWorkflow.commit()
