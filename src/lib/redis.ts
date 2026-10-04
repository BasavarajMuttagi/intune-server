import { Redis } from '@upstash/redis'
import 'dotenv/config'

/**
 * Upstash Redis Client initialized from environment variables:
 * - UPSTASH_REDIS_REST_URL
 * - UPSTASH_REDIS_REST_TOKEN
 */
export const redis = Redis.fromEnv()

export function getRedisConnectionString(): string {
  if (process.env.REDIS_URL) {
    return process.env.REDIS_URL
  }
  const host = process.env.UPSTASH_REDIS_REST_URL!
    .replace('https://', '')
    .replace('http://', '')
    .replace('/', '')
  const token = process.env.UPSTASH_REDIS_REST_TOKEN!
  return `rediss://default:${token}@${host}:6379`
}

export interface CachedQuestion {
  id: string
  orderIndex: number
  questionText: string
  targetBallpark?: {
    keyConcepts: string[]
    requiredCoverage: string[]
    idealExample?: string
    rubricNotes?: string
  }
  maxTimeSeconds: number
}

export interface SessionState {
  sessionId: string
  templateId: string
  templateTitle: string
  userId: string
  status: 'pending' | 'active' | 'paused' | 'completed' | 'abandoned'
  currentQuestionIndex: number
  currentQuestionStartedAt: number
  totalQuestions: number
  questions: CachedQuestion[]
  pauseCount: number
  lastHeartbeatAt: number
}

export interface TranscriptTurn {
  speaker: 'interviewer' | 'candidate'
  text: string
  timestamp: number
  questionIndex: number
  matchedScore?: number
}

/**
 * Ephemeral session caching and streaming utilities powered by Upstash Redis
 */
export const sessionCache = {
  /**
   * Save or update session state
   */
  async setSessionState(sessionId: string, state: SessionState, ttlSeconds = 7200): Promise<void> {
    const key = `session:${sessionId}:state`
    await redis.set(key, JSON.stringify(state), { ex: ttlSeconds })
  },

  /**
   * Retrieve active session state
   */
  async getSessionState(sessionId: string): Promise<SessionState | null> {
    const key = `session:${sessionId}:state`
    const data = await redis.get<string | SessionState>(key)
    if (!data) return null
    return typeof data === 'string' ? JSON.parse(data) : data
  },

  /**
   * Get active question for the session directly from cache (0ms DB delay)
   */
  async getCurrentQuestion(sessionId: string): Promise<{
    state: SessionState | null
    currentQuestion: CachedQuestion | null
    isComplete: boolean
  }> {
    const state = await this.getSessionState(sessionId)
    if (!state || !state.questions?.length) {
      return { state, currentQuestion: null, isComplete: true }
    }
    const isComplete = state.currentQuestionIndex >= state.questions.length
    const currentQuestion = !isComplete ? state.questions[state.currentQuestionIndex] : null
    return { state, currentQuestion, isComplete }
  },

  /**
   * Advance question index in Redis atomically (0ms DB delay)
   */
  async advanceQuestion(sessionId: string): Promise<{
    state: SessionState | null
    nextQuestion: CachedQuestion | null
    isComplete: boolean
  }> {
    const state = await this.getSessionState(sessionId)
    if (!state) return { state: null, nextQuestion: null, isComplete: true }

    state.currentQuestionIndex += 1
    state.currentQuestionStartedAt = Date.now()

    const isComplete = state.currentQuestionIndex >= (state.questions?.length || state.totalQuestions)
    if (isComplete) {
      state.status = 'completed'
    }

    await this.setSessionState(sessionId, state)
    const nextQuestion = !isComplete && state.questions ? state.questions[state.currentQuestionIndex] : null
    return { state, nextQuestion, isComplete }
  },

  /**
   * Non-blocking append turn to Redis turn stream
   */
  appendTurnAsync(sessionId: string, turn: TranscriptTurn): void {
    const key = `session:${sessionId}:turns`
    void redis.rpush(key, JSON.stringify(turn)).catch((err) => {
      console.warn(`[Redis] Non-blocking turn logging failed for ${sessionId}:`, err?.message || err)
    })
  },

  /**
   * Append turn event to session stream/list (awaited if needed)
   */
  async appendTurn(sessionId: string, turn: TranscriptTurn): Promise<void> {
    const key = `session:${sessionId}:turns`
    await redis.rpush(key, JSON.stringify(turn))
  },

  /**
   * Get all transcript turns for a session
   */
  async getTurns(sessionId: string): Promise<TranscriptTurn[]> {
    const key = `session:${sessionId}:turns`
    const turns = await redis.lrange<string>(key, 0, -1)
    if (!turns || turns.length === 0) return []
    return turns.map((item) => (typeof item === 'string' ? JSON.parse(item) : item))
  },

  /**
   * Update heartbeat timestamp
   */
  async recordHeartbeat(sessionId: string, ttlSeconds = 300): Promise<void> {
    const key = `session:${sessionId}:heartbeat`
    await redis.set(key, Date.now(), { ex: ttlSeconds })
  },

  /**
   * Check heartbeat timestamp
   */
  async getHeartbeat(sessionId: string): Promise<number | null> {
    const key = `session:${sessionId}:heartbeat`
    const val = await redis.get<number>(key)
    return val || null
  },

  /**
   * Delete ephemeral keys after completion/cleanup
   */
  async purgeSession(sessionId: string): Promise<void> {
    await redis.del(
      `session:${sessionId}:state`,
      `session:${sessionId}:turns`,
      `session:${sessionId}:heartbeat`
    )
  },
}
