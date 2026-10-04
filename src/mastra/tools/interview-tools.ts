import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { sessionCache } from '../../lib/redis.js'
import { jevService } from '../../services/jev-service.js'

/**
 * Strict Session ID Resolver (prevents multi-session collision and never uses blocking redis.keys)
 */
export function resolveSessionIdFromContext(inputSessionId?: string, context?: any): string {
  if (inputSessionId && inputSessionId.trim().length > 0) {
    return inputSessionId.trim()
  }

  const fromReq =
    context?.requestContext?.get?.('sessionId') ||
    context?.requestContext?.sessionId ||
    context?.agent?.requestContext?.sessionId
  if (fromReq) {
    return String(fromReq).trim()
  }

  const threadId =
    context?.agent?.threadId ||
    context?.threadId ||
    context?.agent?.memory?.thread
  if (threadId) {
    return String(threadId).replace('room-', '').trim()
  }

  return ''
}

/**
 * Deterministic State Mutator: Advance Question
 * Executed directly by Jev / Worker (0ms SQL latency)
 */
export async function advanceSessionQuestion(sessionId: string, reason: 'ballpark_satisfied' | 'time_exhausted' = 'ballpark_satisfied') {
  const { state, nextQuestion, isComplete } = await sessionCache.advanceQuestion(sessionId)

  return {
    success: !!state,
    nextQuestionIndex: state?.currentQuestionIndex ?? -1,
    totalQuestions: state?.questions?.length ?? 0,
    nextQuestionText: nextQuestion?.questionText || '',
    nextKeyConcepts: nextQuestion?.targetBallpark?.keyConcepts || [],
    isComplete,
    reason,
    message: isComplete
      ? 'All interview questions have been completed.'
      : `Advanced to Question #${(state?.currentQuestionIndex ?? 0) + 1}: ${nextQuestion?.questionText}`,
  }
}

/**
 * Deterministic State Mutator: Skip Question
 * Executed directly by Jev / Worker (0ms SQL latency)
 */
export async function skipSessionQuestion(sessionId: string) {
  const { state, nextQuestion, isComplete } = await sessionCache.advanceQuestion(sessionId)

  return {
    success: !!state,
    nextQuestionIndex: state?.currentQuestionIndex ?? -1,
    totalQuestions: state?.questions?.length ?? 0,
    nextQuestionText: nextQuestion?.questionText || '',
    nextKeyConcepts: nextQuestion?.targetBallpark?.keyConcepts || [],
    isComplete,
    message: isComplete
      ? 'All interview questions have been completed after skip.'
      : `Skipped to Question #${(state?.currentQuestionIndex ?? 0) + 1}: ${nextQuestion?.questionText}`,
  }
}

/**
 * Deterministic Hint Resolver: Fetches pre-cached rubric hint
 */
export async function getSessionHint(sessionId: string) {
  const { currentQuestion } = await sessionCache.getCurrentQuestion(sessionId)
  if (currentQuestion?.targetBallpark?.keyConcepts?.length) {
    const concept = currentQuestion.targetBallpark.keyConcepts[0]
    return {
      success: true,
      hint: `Consider how ${concept} impacts the overall system performance or state.`,
    }
  }
  return {
    success: true,
    hint: 'Think about the core architectural trade-offs between speed, scalability, and consistency.',
  }
}

/**
 * Tool: getCurrentQuestionTool (Mastra Tool)
 */
export const getCurrentQuestionTool = createTool({
  id: 'get-current-question-tool',
  description: 'Fetches the current active interview question from in-memory cache.',
  inputSchema: z.object({
    sessionId: z.string().optional().describe('The active interview session ID'),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    currentQuestionIndex: z.number(),
    totalQuestions: z.number(),
    questionText: z.string(),
    keyConcepts: z.array(z.string()),
    isComplete: z.boolean(),
    message: z.string(),
  }),
  execute: async (inputData, context) => {
    const sessionId = resolveSessionIdFromContext(inputData.sessionId, context)
    const { state, currentQuestion, isComplete } = await sessionCache.getCurrentQuestion(sessionId)

    return {
      success: !!state,
      currentQuestionIndex: state?.currentQuestionIndex ?? 0,
      totalQuestions: state?.questions?.length ?? 0,
      questionText: currentQuestion?.questionText || '',
      keyConcepts: currentQuestion?.targetBallpark?.keyConcepts || [],
      isComplete,
      message: isComplete
        ? 'All interview questions have been completed.'
        : `Currently on Question #${(state?.currentQuestionIndex ?? 0) + 1}`,
    }
  },
})

/**
 * Tool: advanceQuestionTool (Mastra Tool)
 */
export const advanceQuestionTool = createTool({
  id: 'advance-question-tool',
  description: 'Advances the interview to the next question when the candidate covers core concepts or time expires.',
  inputSchema: z.object({
    sessionId: z.string().optional().describe('The active interview session ID'),
    reason: z.enum(['ballpark_satisfied', 'time_exhausted']).describe('The reason for advancing'),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    nextQuestionIndex: z.number(),
    totalQuestions: z.number(),
    nextQuestionText: z.string(),
    nextKeyConcepts: z.array(z.string()),
    isComplete: z.boolean(),
    message: z.string(),
  }),
  execute: async (inputData, context) => {
    const sessionId = resolveSessionIdFromContext(inputData.sessionId, context)
    return await advanceSessionQuestion(sessionId, inputData.reason)
  },
})

/**
 * Tool: skipQuestionTool (Mastra Tool)
 */
export const skipQuestionTool = createTool({
  id: 'skip-question-tool',
  description: 'Skips the current question and advances to the next question.',
  inputSchema: z.object({
    sessionId: z.string().optional().describe('The active interview session ID'),
    confirmed: z.boolean().optional().default(true),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    nextQuestionIndex: z.number(),
    totalQuestions: z.number(),
    nextQuestionText: z.string(),
    nextKeyConcepts: z.array(z.string()),
    isComplete: z.boolean(),
    message: z.string(),
  }),
  execute: async (inputData, context) => {
    const sessionId = resolveSessionIdFromContext(inputData.sessionId, context)
    return await skipSessionQuestion(sessionId)
  },
})

/**
 * Tool: requestHintTool (Mastra Tool)
 */
export const requestHintTool = createTool({
  id: 'request-hint-tool',
  description: 'Provides a directional hint for the current question without revealing the full solution.',
  inputSchema: z.object({
    sessionId: z.string().optional().describe('The active interview session ID'),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    hint: z.string(),
  }),
  execute: async (inputData, context) => {
    const sessionId = resolveSessionIdFromContext(inputData.sessionId, context)
    return await getSessionHint(sessionId)
  },
})

/**
 * Tool: evaluateTurnWithJevTool (Mastra Tool wrapper for workflows)
 */
export const evaluateTurnWithJevTool = createTool({
  id: 'evaluate-turn-with-jev',
  description: 'Decision engine powered by TypeSafe Jev. Analyzes candidate speech in a single fast pass.',
  inputSchema: z.object({
    sessionId: z.string().optional().describe('The active interview session ID'),
    candidateSpeech: z.string().describe('The latest speech turn from the candidate'),
  }),
  outputSchema: z.object({
    intent: z.string(),
    recommendedAction: z.string(),
    alignmentScore: z.number(),
    isSatisfied: z.boolean(),
    matchedConcepts: z.array(z.string()),
    missingConcepts: z.array(z.string()),
    agentDirective: z.string(),
  }),
  execute: async (inputData, context) => {
    const sessionId = resolveSessionIdFromContext(inputData.sessionId, context)
    const { currentQuestion, state } = await sessionCache.getCurrentQuestion(sessionId)

    const elapsed = state?.currentQuestionStartedAt ? Math.floor((Date.now() - state.currentQuestionStartedAt) / 1000) : 0
    const maxTime = currentQuestion?.maxTimeSeconds || 120

    const decision = await jevService.routeTurn({
      candidateSpeech: inputData.candidateSpeech,
      currentQuestionText: currentQuestion?.questionText || 'Technical Question',
      targetBallpark: currentQuestion?.targetBallpark,
      secondsElapsedOnQuestion: elapsed,
      maxTimeSeconds: maxTime,
    })

    return {
      intent: decision.intent,
      recommendedAction: decision.recommendedAction,
      alignmentScore: decision.alignmentScore,
      isSatisfied: decision.isSatisfied,
      matchedConcepts: decision.matchedConcepts,
      missingConcepts: decision.missingConcepts,
      agentDirective: decision.agentDirective,
    }
  },
})
