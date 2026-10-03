import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { sessionCache } from '../../lib/redis.js'
import { db, templateQuestions } from '../../db/index.js'
import { eq, asc } from 'drizzle-orm'

/**
 * Tool: advanceQuestionTool
 * Advances to the next question in Redis state machine when candidate
 * meets the target ballpark (>= 80%) or time expires.
 */
export const advanceQuestionTool = createTool({
  id: 'advance-question-tool',
  description: 'Advances the interview to the next question when the candidate gives a complete answer covering core concepts or when the time limit expires.',
  inputSchema: z.object({
    sessionId: z.string().describe('The active interview session ID'),
    reason: z.enum(['ballpark_satisfied', 'time_exhausted']).describe('The reason for advancing'),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    nextQuestionIndex: z.number(),
    isComplete: z.boolean(),
    message: z.string(),
  }),
  execute: async (inputData) => {
    const state = await sessionCache.getSessionState(inputData.sessionId)
    if (!state) {
      return {
        success: false,
        nextQuestionIndex: -1,
        isComplete: true,
        message: 'Session not found in active cache',
      }
    }

    state.currentQuestionIndex += 1
    state.currentQuestionStartedAt = Date.now()

    const isComplete = state.currentQuestionIndex >= state.totalQuestions
    if (isComplete) {
      state.status = 'completed'
    }

    await sessionCache.setSessionState(inputData.sessionId, state)

    return {
      success: true,
      nextQuestionIndex: state.currentQuestionIndex,
      isComplete,
      message: isComplete
        ? 'All interview questions have been completed.'
        : `Successfully advanced to question index ${state.currentQuestionIndex}.`,
    }
  },
})

/**
 * Tool: skipQuestionTool
 * Skips the current question upon confirmed candidate intent.
 */
export const skipQuestionTool = createTool({
  id: 'skip-question-tool',
  description: 'Skips the current question and advances to the next question when the candidate requests to skip and has verbally confirmed.',
  inputSchema: z.object({
    sessionId: z.string().describe('The active interview session ID'),
    confirmed: z.boolean().describe('Whether the candidate explicitly confirmed they want to skip'),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    nextQuestionIndex: z.number(),
    isComplete: z.boolean(),
    message: z.string(),
  }),
  execute: async (inputData) => {
    if (!inputData.confirmed) {
      return {
        success: false,
        nextQuestionIndex: -1,
        isComplete: false,
        message: 'Candidate has not verbally confirmed the skip request yet.',
      }
    }

    const state = await sessionCache.getSessionState(inputData.sessionId)
    if (!state) {
      return {
        success: false,
        nextQuestionIndex: -1,
        isComplete: true,
        message: 'Session state not found in active cache',
      }
    }

    state.currentQuestionIndex += 1
    state.currentQuestionStartedAt = Date.now()

    const isComplete = state.currentQuestionIndex >= state.totalQuestions
    if (isComplete) {
      state.status = 'completed'
    }

    await sessionCache.setSessionState(inputData.sessionId, state)

    return {
      success: true,
      nextQuestionIndex: state.currentQuestionIndex,
      isComplete,
      message: isComplete
        ? 'All interview questions completed after skip.'
        : `Skipped to question index ${state.currentQuestionIndex}.`,
    }
  },
})

/**
 * Tool: requestHintTool
 * Gives a subtle conceptual nudge based on the current question's ballpark without revealing the answer.
 */
export const requestHintTool = createTool({
  id: 'request-hint-tool',
  description: 'Provides a directional hint for the current question when the candidate asks for assistance, without revealing the full solution.',
  inputSchema: z.object({
    sessionId: z.string().describe('The active interview session ID'),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    hint: z.string(),
  }),
  execute: async (inputData) => {
    const state = await sessionCache.getSessionState(inputData.sessionId)
    if (!state) {
      return { success: false, hint: 'Focus on core system architecture and trade-offs.' }
    }

    // Retrieve question from Turso DB to provide an aligned hint
    const questions = await db
      .select()
      .from(templateQuestions)
      .where(eq(templateQuestions.templateId, state.templateId))
      .orderBy(asc(templateQuestions.orderIndex))

    const currentQ = questions[state.currentQuestionIndex]
    if (currentQ && currentQ.targetBallpark?.keyConcepts?.length) {
      const concept = currentQ.targetBallpark.keyConcepts[0]
      return {
        success: true,
        hint: `Consider how ${concept} impacts the overall system behavior or state.`,
      }
    }

    return {
      success: true,
      hint: 'Think about the core operational trade-offs between performance, durability, and complexity.',
    }
  },
})
