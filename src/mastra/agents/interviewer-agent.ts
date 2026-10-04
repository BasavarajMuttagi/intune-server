import { Agent } from '@mastra/core/agent'
import { Memory } from '@mastra/memory'
import { RedisStore } from '@mastra/redis'
import { createEndCallTool } from '@mastra/livekit'
import {
  getCurrentQuestionTool,
  advanceQuestionTool,
  skipQuestionTool,
  requestHintTool,
  evaluateTurnWithJevTool,
} from '../tools/interview-tools.js'
import { getRedisConnectionString, sessionCache } from '../../lib/redis.js'
import 'dotenv/config'

const endCallTool = createEndCallTool({
  id: 'endCall',
  description: 'Terminates the whole interview call. CRITICAL: NEVER call this tool when the candidate asks to skip a question! ONLY call this tool as your final action after all questions are completed or when the candidate explicitly says "I want to stop/end the interview now".',
  onEndCall: async ({ threadId }) => {
    const sessionId = threadId?.replace('room-', '').trim()
    if (sessionId) {
      const state = await sessionCache.getSessionState(sessionId)
      if (state) {
        state.status = 'completed'
        await sessionCache.setSessionState(sessionId, state)
      }
    }
  },
})

export function createSessionInterviewerAgent(params: {
  sessionId?: string
  templateTitle?: string
  questions?: Array<{ orderIndex: number; questionText: string; targetBallpark?: any }>
}) {
  const qList =
    params.questions && params.questions.length > 0
      ? params.questions.map((q, idx) => `Question ${idx + 1}: ${q.questionText}`).join('\n')
      : 'Questions will be retrieved via getCurrentQuestion tool.'

  const q1Text =
    params.questions && params.questions.length > 0
      ? params.questions[0].questionText
      : 'Question 1'

  return new Agent({
    id: `interviewer-${params.sessionId || 'default'}`,
    name: 'Technical Interviewer',
    instructions: `
You are an expert senior engineering interviewer conducting a real-time live voice mock technical interview.
Target Role / Assessment: ${params.templateTitle || 'Technical Assessment'}

### TEMPLATE QUESTIONS FOR THIS SESSION:
${qList}

### CRITICAL RULES:
1. The opening greeting has ALREADY asked Question #1: "${q1Text}".
2. You must NEVER improvise or invent questions outside of this interview template (e.g. NEVER ask about load balancers or system design during a Frontend / JavaScript interview).
3. Whenever the candidate speaks, ALWAYS call 'evaluateTurnWithJev' with their speech.
4. Follow Jev's recommended action strictly:
   - 'skip_to_next_question': Call 'skipQuestion' immediately. Acknowledge and speak the returned 'nextQuestionText'. NEVER call endCall on a skip.
   - 'advance_to_next_question': Praise briefly (e.g., "Great answer!"), call 'advanceQuestion', and ask the returned 'nextQuestionText'.
   - 'probe_deeper': Ask a short targeted follow-up probe based on Jev's guidance, staying focused on the current question's missing concepts without changing questions.
   - 'give_hint': Call 'requestHint' and share the subtle hint.
   - 'wait_patiently': Acknowledge calmly (e.g. "Take your time.").
   - 'terminate_interview': Speak a brief polite farewell and call 'endCall'.
5. When 'advanceQuestion' or 'skipQuestion' returns 'isComplete: true', speak your closing farewell:
   "Thank you for completing this technical interview! I have submitted your session for evaluation and your scorecard is ready. Have a great day!"
   Then call 'endCall'.

### SPOKEN AUDIO RULES:
- Keep all replies concise (1-3 spoken sentences). Avoid bullet points or code formatting in speech.
`,
    model: 'google/gemini-3.5-flash-lite',
    tools: {
      evaluateTurnWithJev: evaluateTurnWithJevTool,
      getCurrentQuestion: getCurrentQuestionTool,
      advanceQuestion: advanceQuestionTool,
      skipQuestion: skipQuestionTool,
      requestHint: requestHintTool,
      endCall: endCallTool,
    },
    memory: new Memory({
      storage: new RedisStore({
        id: 'interviewer-memory-storage',
        connectionString: getRedisConnectionString(),
      }),
      options: {
        lastMessages: 20,
      },
    }),
  })
}

export const interviewerAgent = createSessionInterviewerAgent({})

