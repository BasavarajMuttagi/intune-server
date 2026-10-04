import { fileURLToPath } from 'node:url'
import { createLiveKitWorker, runLiveKitWorker } from '@mastra/livekit/worker'
import { createDeepgramSTT, createDeepgramTTS } from '../lib/voice-agent-config.js'
import { sessionCache } from '../lib/redis.js'
import { mastra } from './index.js'
import 'dotenv/config'

import { interviewerAgent, createSessionInterviewerAgent } from './agents/interviewer-agent.js'
import { jevService } from '../services/jev-service.js'
import { advanceSessionQuestion, skipSessionQuestion, getSessionHint } from './tools/interview-tools.js'

export default createLiveKitWorker({
  mastra,
  agent: async ({ metadata }) => {
    try {
      const sessionId =
        (metadata.threadId || '').replace('room-', '').trim() ||
        (metadata.requestContext as any)?.sessionId
      if (!sessionId) return interviewerAgent

      const state = await sessionCache.getSessionState(sessionId)
      if (state) {
        return createSessionInterviewerAgent({
          sessionId,
          templateTitle: state.templateTitle || 'Technical Assessment',
        })
      }
    } catch (err) {
      console.warn('[VoiceWorker] Dynamic agent resolution error:', err)
    }
    return interviewerAgent
  },
  stt: createDeepgramSTT(),
  tts: createDeepgramTTS(),
  turnDetection: 'stt',
  turnHandling: {
    endpointing: {
      mode: 'dynamic',
      minDelay: 250,
      maxDelay: 2000,
    },
    interruption: {
      resumeFalseInterruption: true,
    },
  },
  configuration: {
    greeting: {
      text: async (ctx) => {
        try {
          const sessionId =
            (ctx.metadata.threadId || ctx.roomName).replace('room-', '').trim() ||
            (ctx.metadata.requestContext as any)?.sessionId

          if (sessionId) {
            const { currentQuestion, state } = await sessionCache.getCurrentQuestion(sessionId)
            if (currentQuestion?.questionText) {
              const title = state?.templateTitle ? `for your ${state.templateTitle}` : ''
              return `Hello! Welcome to your technical interview ${title}. I'll be your interviewer today. Let's begin with our first question: ${currentQuestion.questionText}`
            }
          }
        } catch (err) {
          console.warn('[VoiceWorker] Greeting resolver error:', err)
        }
        return "Hello! Welcome to your technical interview. I'll be your interviewer today. Whenever you're ready, let me know and we'll begin."
      },
    },
    endCall: {},
  },
  onTurnComplete: async (ctx) => {
    // 100% Non-blocking, fire-and-forget transcript logging (0ms blocking on audio pipeline)
    try {
      const sessionId = ctx.memory ? ctx.memory.thread.replace('room-', '').trim() : undefined
      if (!sessionId) return

      const state = await sessionCache.getSessionState(sessionId)
      const qIndex = state?.currentQuestionIndex ?? 0

      // Fire-and-forget user message recording
      for (const msg of ctx.messages) {
        if (msg.role === 'user' && msg.content) {
          const text = typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content)
          sessionCache.appendTurnAsync(sessionId, {
            speaker: 'candidate',
            text,
            timestamp: Date.now(),
            questionIndex: qIndex,
          })

          // Jev Decision Routing (Pre-turn evaluation for state progression)
          if (state && !state.questions?.[qIndex]) break
          const currentQ = state?.questions?.[qIndex]
          const elapsed = state?.currentQuestionStartedAt
            ? Math.floor((Date.now() - state.currentQuestionStartedAt) / 1000)
            : 0

          void jevService
            .routeTurn({
              candidateSpeech: text,
              currentQuestionText: currentQ?.questionText || '',
              targetBallpark: currentQ?.targetBallpark,
              secondsElapsedOnQuestion: elapsed,
              maxTimeSeconds: currentQ?.maxTimeSeconds || 120,
            })
            .then(async (decision) => {
              if (decision.recommendedAction === 'advance_to_next_question') {
                await advanceSessionQuestion(sessionId, 'ballpark_satisfied')
              } else if (decision.recommendedAction === 'skip_to_next_question') {
                await skipSessionQuestion(sessionId)
              }
            })
            .catch((err) => {
              console.warn('[VoiceWorker] Background Jev state routing error:', err?.message || err)
            })
        }
      }

      // Fire-and-forget assistant speech recording
      if (ctx.result?.text) {
        sessionCache.appendTurnAsync(sessionId, {
          speaker: 'interviewer',
          text: ctx.result.text,
          timestamp: Date.now(),
          questionIndex: qIndex,
        })
      }
    } catch (err) {
      console.warn('[VoiceWorker] Background turn recording error:', err)
    }
  },
  onCallEnd: async ({ roomName, metadata }) => {
    const sessionId = (metadata.threadId || roomName).replace('room-', '').trim()
    const userId = metadata.resourceId
    const templateId = (metadata.requestContext as any)?.templateId

    if (sessionId && userId && templateId) {
      try {
        const workflow = mastra.getWorkflow('interviewEvaluationWorkflow')
        if (workflow) {
          const run = await workflow.createRun()
          await run.start({
            inputData: {
              sessionId,
              userId,
              templateId,
            },
          })
        }
      } catch (err) {
        console.warn('[VoiceWorker] onCallEnd auto-evaluation trigger:', err)
      }
    }
  },
})

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runLiveKitWorker({ entry: import.meta.url, agentName: 'interview-agent' })
}
