import { Mastra } from '@mastra/core/mastra'
import { PinoLogger } from '@mastra/loggers'
import { LibSQLStore } from '@mastra/libsql'
import {
  Observability,
  MastraStorageExporter,
  MastraPlatformExporter,
  SensitiveDataFilter,
} from '@mastra/observability'
import { liveKitConnectionRoute } from '@mastra/livekit'

// Agents
import { interviewerAgent } from './agents/interviewer-agent.js'
import { templateGeneratorAgent } from './agents/template-generator-agent.js'
import { evaluatorAgent } from './agents/evaluator-agent.js'

// Tools
import {
  getCurrentQuestionTool,
  advanceQuestionTool,
  skipQuestionTool,
  requestHintTool,
  evaluateTurnWithJevTool,
} from './tools/interview-tools.js'

// Workflows
import { templateGenerationWorkflow } from './workflows/template-generation.js'
import { interviewEvaluationWorkflow } from './workflows/interview-evaluation.js'

export const mastra = new Mastra({
  workflows: {
    templateGenerationWorkflow,
    interviewEvaluationWorkflow,
  },
  agents: {
    interviewer: interviewerAgent,
    templateGenerator: templateGeneratorAgent,
    evaluator: evaluatorAgent,
  },
  tools: {
    evaluateTurnWithJev: evaluateTurnWithJevTool,
    getCurrentQuestion: getCurrentQuestionTool,
    advanceQuestion: advanceQuestionTool,
    skipQuestion: skipQuestionTool,
    requestHint: requestHintTool,
  },
  server: {
    apiRoutes: [liveKitConnectionRoute({ agentName: 'interview-agent' })],
  },
  storage: new LibSQLStore({
    id: 'mastra-storage',
    url: 'file:mastra.db',
  }),
  logger: new PinoLogger({
    name: 'Mastra',
    level: 'info',
  }),
  observability: new Observability({
    configs: {
      default: {
        serviceName: 'mastra',
        exporters: [
          new MastraStorageExporter(),
          new MastraPlatformExporter(),
        ],
        spanOutputProcessors: [
          new SensitiveDataFilter(),
        ],
      },
    },
  }),
})
