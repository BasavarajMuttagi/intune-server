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

export interface SessionState {
  sessionId: string
  templateId: string
  userId: string
  status: 'pending' | 'active' | 'paused' | 'completed' | 'abandoned'
  currentQuestionIndex: number
  currentQuestionStartedAt: number
  totalQuestions: number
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
   * Append turn event to session stream/list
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
