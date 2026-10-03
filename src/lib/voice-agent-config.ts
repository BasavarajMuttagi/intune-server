import * as deepgram from '@livekit/agents-plugin-deepgram'
import { initializeLogger } from '@livekit/agents'
import 'dotenv/config'

try {
  initializeLogger({ pretty: true, level: 'info' })
} catch {
  // Logger already initialized
}

/**
 * Creates Deepgram STT plugin instance
 */
export function createDeepgramSTT() {
  return new deepgram.STTv2({
    model: 'flux-general-en',
    apiKey: process.env.DEEPGRAM_API_KEY!,
  })
}

/**
 * Creates Deepgram TTS plugin instance
 */
export function createDeepgramTTS() {
  return new deepgram.TTS({
    model: 'aura-2-asteria-en',
    apiKey: process.env.DEEPGRAM_API_KEY!,
  })
}
