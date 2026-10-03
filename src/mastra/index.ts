import { Mastra } from '@mastra/core/mastra'
import { PinoLogger } from '@mastra/loggers'
import { LibSQLStore } from '@mastra/libsql'
import { DuckDBStore } from '@mastra/duckdb'
import { MastraCompositeStore } from '@mastra/core/storage'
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
  advanceQuestionTool,
  skipQuestionTool,
  requestHintTool,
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
    advanceQuestion: advanceQuestionTool,
    skipQuestion: skipQuestionTool,
    requestHint: requestHintTool,
  },
  server: {
    apiRoutes: [liveKitConnectionRoute({ agentName: 'interview-agent' })],
  },
  storage: new MastraCompositeStore({
    id: 'composite-storage',
    default: new LibSQLStore({
      id: 'mastra-storage',
      url: process.env.DATABASE_URL!,
      authToken: process.env.TOKEN!,
    }),
    domains: {
      observability: await new DuckDBStore().getStore('observability'),
    },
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
