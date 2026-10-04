import { fileURLToPath } from 'node:url'
import { createLiveKitWorker, runLiveKitWorker } from '@mastra/livekit/worker'
import { createDeepgramSTT, createDeepgramTTS } from '../lib/voice-agent-config.js'
import { sessionCache } from '../lib/redis.js'
import { mastra } from './index.js'
import 'dotenv/config'

import { db, templateQuestions, templates, interviewSessions } from '../db/index.js'
import { eq, asc } from 'drizzle-orm'
import { interviewerAgent, createSessionInterviewerAgent } from './agents/interviewer-agent.js'

export default createLiveKitWorker({
  mastra,
  agent: async ({ metadata }) => {
    try {
      const sessionId =
        (metadata.threadId || '').replace('room-', '').trim() ||
        (metadata.requestContext as any)?.sessionId
      if (!sessionId) return interviewerAgent

      let templateId = (metadata.requestContext as any)?.templateId
      let templateTitle = 'Technical Assessment'

      if (!templateId) {
        const state = await sessionCache.getSessionState(sessionId)
        templateId = state?.templateId
      }

      if (!templateId) {
        const [dbSession] = await db
          .select()
          .from(interviewSessions)
          .where(eq(interviewSessions.id, sessionId))
        templateId = dbSession?.templateId
      }

      if (templateId) {
        const [tmpl] = await db
          .select()
          .from(templates)
          .where(eq(templates.id, templateId))
        if (tmpl?.title) {
          templateTitle = tmpl.title
        }

        const questions = await db
          .select()
          .from(templateQuestions)
          .where(eq(templateQuestions.templateId, templateId))
          .orderBy(asc(templateQuestions.orderIndex))

        if (questions.length > 0) {
          return createSessionInterviewerAgent({
            sessionId,
            templateTitle,
            questions,
          })
        }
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
      minDelay: 300,
      maxDelay: 2500,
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
            let templateId = (ctx.metadata.requestContext as any)?.templateId
            if (!templateId) {
              const state = await sessionCache.getSessionState(sessionId)
              templateId = state?.templateId
            }
            if (!templateId) {
              const [dbSession] = await db
                .select()
                .from(interviewSessions)
                .where(eq(interviewSessions.id, sessionId))
              templateId = dbSession?.templateId
            }

            if (templateId) {
              const questions = await db
                .select()
                .from(templateQuestions)
                .where(eq(templateQuestions.templateId, templateId))
                .orderBy(asc(templateQuestions.orderIndex))

              if (questions.length > 0) {
                const q1 = questions[0].questionText
                return `Hello! Welcome to your technical interview. I'll be your interviewer today. Let's begin with our first question: ${q1}`
              }
            }
          }
        } catch (err) {
          console.warn('[VoiceWorker] Greeting resolver error:', err)
        }
        return "Hello! Welcome to your technical interview. I'll be your interviewer today. Whenever you're ready, let me know and we'll dive right into our first topic."
      },
    },
    endCall: {},
  },
  onTurnComplete: async (ctx) => {
    try {
      const sessionId = ctx.memory ? ctx.memory.thread.replace('room-', '').trim() : undefined
      if (!sessionId) return

      const state = await sessionCache.getSessionState(sessionId)
      const qIndex = state?.currentQuestionIndex ?? 0

      // Append user / candidate messages from this turn
      for (const msg of ctx.messages) {
        if (msg.role === 'user' && msg.content) {
          const text = typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content)
          await sessionCache.appendTurn(sessionId, {
            speaker: 'candidate',
            text,
            timestamp: Date.now(),
            questionIndex: qIndex,
          })
        }
      }

      // Append assistant reply from this turn
      if (ctx.result?.text) {
        await sessionCache.appendTurn(sessionId, {
          speaker: 'interviewer',
          text: ctx.result.text,
          timestamp: Date.now(),
          questionIndex: qIndex,
        })
      }
    } catch (err) {
      console.warn('[VoiceWorker] Turn recording error:', err)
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
