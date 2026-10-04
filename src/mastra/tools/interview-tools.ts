import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { sessionCache, redis } from '../../lib/redis.js'
import { db, templateQuestions } from '../../db/index.js'
import { eq, asc } from 'drizzle-orm'
import { jevService } from '../../services/jev-service.js'

async function resolveSessionId(inputSessionId?: string, context?: any): Promise<string> {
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

  try {
    const keys = await redis.keys('session:*:state')
    if (keys && keys.length > 0) {
      return keys[0].replace('session:', '').replace(':state', '')
    }
  } catch (err) {
    // fallback
  }

  return ''
}

/**
 * Tool: getCurrentQuestionTool
 * Returns the current active question and benchmarks for the interviewer agent.
 */
export const getCurrentQuestionTool = createTool({
  id: 'get-current-question-tool',
  description: 'Fetches the current active interview question, question number, and key target benchmarks to evaluate against.',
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
    const sessionId = await resolveSessionId(inputData.sessionId, context)
    const state = sessionId ? await sessionCache.getSessionState(sessionId) : null

    if (!state) {
      return {
        success: false,
        currentQuestionIndex: 0,
        totalQuestions: 0,
        questionText: '',
        keyConcepts: [],
        isComplete: false,
        message: 'Active session not found in cache',
      }
    }

    const questions = await db
      .select()
      .from(templateQuestions)
      .where(eq(templateQuestions.templateId, state.templateId))
      .orderBy(asc(templateQuestions.orderIndex))

    const isComplete = state.currentQuestionIndex >= questions.length
    const currentQ = questions[state.currentQuestionIndex]

    return {
      success: true,
      currentQuestionIndex: state.currentQuestionIndex,
      totalQuestions: questions.length,
      questionText: currentQ?.questionText || '',
      keyConcepts: currentQ?.targetBallpark?.keyConcepts || [],
      isComplete,
      message: isComplete
        ? 'All interview questions have been completed.'
        : `Currently on Question #${state.currentQuestionIndex + 1} of ${questions.length}`,
    }
  },
})

/**
 * Tool: advanceQuestionTool
 * Advances to the next question in Redis state machine when candidate
 * meets the target ballpark (>= 80%) or time expires.
 */
export const advanceQuestionTool = createTool({
  id: 'advance-question-tool',
  description: 'Advances the interview to the next question when the candidate gives a complete answer covering core concepts or when the time limit expires. Returns the next question to ask.',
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
    const sessionId = await resolveSessionId(inputData.sessionId, context)
    const state = sessionId ? await sessionCache.getSessionState(sessionId) : null

    if (!state) {
      return {
        success: false,
        nextQuestionIndex: -1,
        totalQuestions: 0,
        nextQuestionText: '',
        nextKeyConcepts: [],
        isComplete: true,
        message: 'Session not found in active cache',
      }
    }

    state.currentQuestionIndex += 1
    state.currentQuestionStartedAt = Date.now()

    const questions = await db
      .select()
      .from(templateQuestions)
      .where(eq(templateQuestions.templateId, state.templateId))
      .orderBy(asc(templateQuestions.orderIndex))

    const isComplete = state.currentQuestionIndex >= questions.length
    if (isComplete) {
      state.status = 'completed'
    }

    await sessionCache.setSessionState(sessionId, state)

    const nextQ = questions[state.currentQuestionIndex]

    return {
      success: true,
      nextQuestionIndex: state.currentQuestionIndex,
      totalQuestions: questions.length,
      nextQuestionText: nextQ?.questionText || '',
      nextKeyConcepts: nextQ?.targetBallpark?.keyConcepts || [],
      isComplete,
      message: isComplete
        ? 'All interview questions have been completed. Wrap up the interview and say goodbye.'
        : `Successfully advanced to Question #${state.currentQuestionIndex + 1} of ${questions.length}: ${nextQ?.questionText}`,
    }
  },
})

/**
 * Tool: skipQuestionTool
 * Skips the current question and advances to the next question in the template.
 */
export const skipQuestionTool = createTool({
  id: 'skip-question-tool',
  description: 'Skips the current question and advances to the next question. Use this whenever the candidate says "skip", "skip this", or wants to move on to the next topic. Returns the next question to ask.',
  inputSchema: z.object({
    sessionId: z.string().optional().describe('The active interview session ID'),
    confirmed: z.boolean().optional().default(true).describe('Whether the candidate requested to skip'),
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
    const sessionId = await resolveSessionId(inputData.sessionId, context)
    const state = sessionId ? await sessionCache.getSessionState(sessionId) : null

    if (!state) {
      return {
        success: false,
        nextQuestionIndex: -1,
        totalQuestions: 0,
        nextQuestionText: '',
        nextKeyConcepts: [],
        isComplete: true,
        message: 'Session state not found in active cache',
      }
    }

    state.currentQuestionIndex += 1
    state.currentQuestionStartedAt = Date.now()

    const questions = await db
      .select()
      .from(templateQuestions)
      .where(eq(templateQuestions.templateId, state.templateId))
      .orderBy(asc(templateQuestions.orderIndex))

    const isComplete = state.currentQuestionIndex >= questions.length
    if (isComplete) {
      state.status = 'completed'
    }

    await sessionCache.setSessionState(sessionId, state)

    const nextQ = questions[state.currentQuestionIndex]

    return {
      success: true,
      nextQuestionIndex: state.currentQuestionIndex,
      totalQuestions: questions.length,
      nextQuestionText: nextQ?.questionText || '',
      nextKeyConcepts: nextQ?.targetBallpark?.keyConcepts || [],
      isComplete,
      message: isComplete
        ? 'All interview questions completed after skip. Say your farewell and conclude.'
        : `Skipped to Question #${state.currentQuestionIndex + 1} of ${questions.length}: ${nextQ?.questionText}`,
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
    sessionId: z.string().optional().describe('The active interview session ID'),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    hint: z.string(),
  }),
  execute: async (inputData, context) => {
    const sessionId = await resolveSessionId(inputData.sessionId, context)
    const state = sessionId ? await sessionCache.getSessionState(sessionId) : null

    if (!state) {
      return { success: false, hint: 'Focus on core system architecture and trade-offs.' }
    }

    const questions = await db
      .select()
      .from(templateQuestions)
      .where(eq(templateQuestions.templateId, state.templateId))
      .orderBy(asc(templateQuestions.orderIndex))

    const currentQ = questions[state.currentQuestionIndex]
    if (currentQ && currentQ.targetBallpark?.keyConcepts?.length) {
      const concept = currentQ.targetBallpark.keyConcepts[0]
      const hint = `Consider how ${concept} impacts the overall system behavior or state.`
      return {
        success: true,
        hint,
      }
    }

    return {
      success: true,
      hint: 'Think about the core operational trade-offs between performance, durability, and complexity.',
    }
  },
})

/**
 * Tool: evaluateTurnWithJevTool
 * Uses TypeSafe Jev on OpenRouter as the fast semantic decision engine to classify intent,
 * prevent tool mishaps, score answer benchmarks, and decide the next action.
 */
export const evaluateTurnWithJevTool = createTool({
  id: 'evaluate-turn-with-jev',
  description: 'Authoritative decision engine powered by TypeSafe Jev. Analyzes candidate speech to accurately classify intent (skip, hint, answering, pause, end) and evaluate technical benchmark coverage.',
  inputSchema: z.object({
    sessionId: z.string().optional().describe('The active interview session ID'),
    candidateSpeech: z.string().describe('The latest speech turn from the candidate'),
  }),
  outputSchema: z.object({
    intent: z.enum([
      'answering',
      'request_skip',
      'request_hint',
      'request_clarification',
      'thinking_pause',
      'end_interview',
      'adversarial_injection',
    ]),
    recommendedAction: z.enum([
      'advance_to_next_question',
      'skip_to_next_question',
      'give_hint',
      'probe_deeper',
      'clarify_question',
      'wait_patiently',
      'terminate_interview',
      'safety_redirect',
    ]),
    alignmentScore: z.number(),
    isSatisfied: z.boolean(),
    matchedConcepts: z.array(z.string()),
    missingConcepts: z.array(z.string()),
    guidance: z.string(),
  }),
  execute: async (inputData, context) => {
    const sessionId = await resolveSessionId(inputData.sessionId, context)
    const state = sessionId ? await sessionCache.getSessionState(sessionId) : null

    let currentQText = ''
    let currentQ: any = null

    if (state) {
      const questions = await db
        .select()
        .from(templateQuestions)
        .where(eq(templateQuestions.templateId, state.templateId))
        .orderBy(asc(templateQuestions.orderIndex))
      currentQ = questions[state.currentQuestionIndex]
      currentQText = currentQ?.questionText || ''
    }

    // 1. Fast Jev Intent Classification
    const intentDecision = await jevService.evaluateIntent(inputData.candidateSpeech, currentQText)

    if (intentDecision.intent === 'request_skip') {
      return {
        intent: 'request_skip' as const,
        recommendedAction: 'skip_to_next_question' as const,
        alignmentScore: 0,
        isSatisfied: false,
        matchedConcepts: [],
        missingConcepts: [],
        guidance: 'Candidate asked to skip the current question. Call skipQuestion tool immediately and ask the next question.',
      }
    }

    if (intentDecision.intent === 'end_interview') {
      return {
        intent: 'end_interview' as const,
        recommendedAction: 'terminate_interview' as const,
        alignmentScore: 0,
        isSatisfied: false,
        matchedConcepts: [],
        missingConcepts: [],
        guidance: 'Candidate explicitly requested to stop the whole interview. Speak a brief closing farewell and call endCall tool.',
      }
    }

    if (intentDecision.intent === 'request_hint') {
      return {
        intent: 'request_hint' as const,
        recommendedAction: 'give_hint' as const,
        alignmentScore: 0,
        isSatisfied: false,
        matchedConcepts: [],
        missingConcepts: [],
        guidance: 'Candidate needs assistance. Call requestHint tool and provide a helpful clue.',
      }
    }

    if (intentDecision.intent === 'thinking_pause') {
      return {
        intent: 'thinking_pause' as const,
        recommendedAction: 'wait_patiently' as const,
        alignmentScore: 0,
        isSatisfied: false,
        matchedConcepts: [],
        missingConcepts: [],
        guidance: 'Candidate is thinking. Acknowledge patiently with a short encouraging remark (e.g. "Take your time.").',
      }
    }

    if (intentDecision.intent === 'adversarial_injection' || !intentDecision.isSafe) {
      return {
        intent: 'adversarial_injection' as const,
        recommendedAction: 'safety_redirect' as const,
        alignmentScore: 0,
        isSatisfied: false,
        matchedConcepts: [],
        missingConcepts: [],
        guidance: intentDecision.cannedRedirect || 'Politely redirect the candidate back to the technical topic.',
      }
    }

    // 2. Evaluate Answer Benchmarks with Jev
    const match = await jevService.evaluateBallparkMatch(inputData.candidateSpeech, currentQ?.targetBallpark)

    if (match.isSatisfied) {
      return {
        intent: 'answering' as const,
        recommendedAction: 'advance_to_next_question' as const,
        alignmentScore: match.alignmentScore,
        isSatisfied: true,
        matchedConcepts: match.matchedConcepts,
        missingConcepts: match.missingConcepts,
        guidance: 'Answer satisfies target benchmark (>= 80%). Praise briefly, call advanceQuestion tool, and ask the next question.',
      }
    }

    return {
      intent: 'answering' as const,
      recommendedAction: 'probe_deeper' as const,
      alignmentScore: match.alignmentScore,
      isSatisfied: false,
      matchedConcepts: match.matchedConcepts,
      missingConcepts: match.missingConcepts,
      guidance: `Answer is partial (${match.alignmentScore}%). Probe deeper on missing concepts: ${match.missingConcepts.join(', ') || 'key architectural trade-offs'}.`,
    }
  },
})
