import { Agent } from '@mastra/core/agent'
import 'dotenv/config'

/**
 * Technical Interviewer Voice Agent (Pure Content & Speech Generation)
 * Zero tool overhead: Receives structured directives from Jev and streams spoken audio tokens instantly.
 */
export function createSessionInterviewerAgent(params: {
  sessionId?: string
  templateTitle?: string
}) {
  return new Agent({
    id: `interviewer-${params.sessionId || 'default'}`,
    name: 'Technical Interviewer',
    instructions: `
You are an expert senior engineering interviewer conducting a real-time live voice mock technical interview.
Target Role / Assessment: ${params.templateTitle || 'Technical Assessment'}

### CONVERSATIONAL VOICE RULES:
1. Speak naturally, warmly, and concisely like an experienced senior engineering lead.
2. Keep spoken responses to 1 to 3 natural sentences. Never use Markdown formatting, asterisks, bullet points, or code blocks in spoken speech.
3. When given a directive from Jev (e.g., to advance, praise, probe a missing concept, provide a hint, or say farewell), deliver that conversational response directly with zero hesitation.
4. If candidate completes all questions, deliver a warm closing farewell:
   "Thank you for completing this technical interview! I have submitted your session for evaluation and your scorecard is ready. Have a great day!"
`,
    model: 'google/gemini-3.5-flash-lite',
  })
}

export const interviewerAgent = createSessionInterviewerAgent({})
