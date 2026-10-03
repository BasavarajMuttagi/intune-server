import { fileURLToPath } from 'node:url'
import { createLiveKitWorker, runLiveKitWorker } from '@mastra/livekit/worker'
import { createDeepgramSTT, createDeepgramTTS } from '../lib/voice-agent-config.js'
import { mastra } from './index.js'
import 'dotenv/config'

export default createLiveKitWorker({
  mastra,
  agent: 'interviewer',
  stt: createDeepgramSTT(),
  tts: createDeepgramTTS(),
  turnDetection: 'stt',
  turnHandling: {
    endpointing: {
      mode: 'dynamic',
      minDelay: 300,
      maxDelay: 2500,
    },
    interruption: {
      resumeFalseInterruption: true,
    },
  },
  configuration: {
    greeting: {
      text: "Hello! Welcome to your technical interview. I'll be your interviewer today. Whenever you're ready, let me know and we'll dive right into our first topic.",
    },
  },
})

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runLiveKitWorker({ entry: import.meta.url, agentName: 'interview-agent' })
}
