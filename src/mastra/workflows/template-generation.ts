import { createWorkflow, createStep } from '@mastra/core/workflows'
import { z } from 'zod'
import { templateGeneratorAgent } from '../agents/template-generator-agent.js'
import { db, templates, templateQuestions } from '../../db/index.js'
import type { TargetBallpark } from '../../db/schema.js'

const QuestionSchema = z.object({
  questionText: z.string(),
  maxTimeSeconds: z.number().default(120),
  targetBallpark: z.object({
    keyConcepts: z.array(z.string()),
    requiredCoverage: z.array(z.string()),
    idealExample: z.string().optional(),
    rubricNotes: z.string().optional(),
  }),
})

const TemplateOutputSchema = z.object({
  title: z.string(),
  description: z.string().optional(),
  estimatedDurationMinutes: z.number().default(20),
  questions: z.array(QuestionSchema),
})

/**
 * Step 1: Synthesize Question Bank with Gemini
 */
const synthesizeQuestionBankStep = createStep({
  id: 'synthesize-question-bank',
  description: 'Generates structured interview questions with hidden target ballparks based on topics and reference URLs',
  inputSchema: z.object({
    userId: z.string(),
    title: z.string(),
    description: z.string().optional(),
    topics: z.array(z.string()),
    referenceUrls: z.array(z.string()),
    questionCount: z.number().default(10),
  }),
  outputSchema: z.object({
    userId: z.string(),
    title: z.string(),
    description: z.string().optional(),
    topics: z.array(z.string()),
    referenceUrls: z.array(z.string()),
    questionCount: z.number(),
    estimatedDurationMinutes: z.number(),
    questions: z.array(
      z.object({
        questionText: z.string(),
        maxTimeSeconds: z.number(),
        targetBallpark: z.object({
          keyConcepts: z.array(z.string()),
          requiredCoverage: z.array(z.string()),
          idealExample: z.string().optional(),
          rubricNotes: z.string().optional(),
        }),
      })
    ),
  }),
  execute: async ({ inputData }) => {
    const prompt = `
Generate a comprehensive, high-standard mock interview question bank with ${inputData.questionCount} questions.

Interview Focus:
- Title: ${inputData.title}
- Description: ${inputData.description || 'General technical assessment'}
- Core Topics: ${inputData.topics.join(', ')}
- Reference URLs / Documentation: ${inputData.referenceUrls.length ? inputData.referenceUrls.join(', ') : 'Standard industry best practices'}

Output a JSON object matching this schema:
{
  "title": "${inputData.title}",
  "description": "${inputData.description || ''}",
  "estimatedDurationMinutes": ${Math.max(15, inputData.questionCount * 2)},
  "questions": [
    {
      "questionText": "...",
      "maxTimeSeconds": 120,
      "targetBallpark": {
        "keyConcepts": ["concept1", "concept2"],
        "requiredCoverage": ["aspect1", "aspect2"],
        "idealExample": "...",
        "rubricNotes": "..."
      }
    }
  ]
}
`

    const response = await templateGeneratorAgent.generate(prompt, {
      structuredOutput: {
        schema: TemplateOutputSchema,
      },
    })

    const parsed: any = response.object || JSON.parse(response.text || '{}')
    const rawQuestions: any[] = parsed.questions || []

    const formattedQuestions = rawQuestions.map((q) => ({
      questionText: q.questionText || 'Technical scenario question',
      maxTimeSeconds: q.maxTimeSeconds || 120,
      targetBallpark: {
        keyConcepts: q.targetBallpark?.keyConcepts || [],
        requiredCoverage: q.targetBallpark?.requiredCoverage || [],
        idealExample: q.targetBallpark?.idealExample,
        rubricNotes: q.targetBallpark?.rubricNotes,
      },
    }))

    return {
      userId: inputData.userId,
      title: inputData.title,
      description: inputData.description || parsed.description || '',
      topics: inputData.topics,
      referenceUrls: inputData.referenceUrls,
      questionCount: inputData.questionCount,
      estimatedDurationMinutes: parsed.estimatedDurationMinutes || inputData.questionCount * 2,
      questions: formattedQuestions,
    }
  },
})

/**
 * Step 2: Persist Template & Questions to Turso DB
 */
const persistTemplateStep = createStep({
  id: 'persist-template-to-db',
  description: 'Saves the synthesized template and question bank into Turso DB',
  inputSchema: z.object({
    userId: z.string(),
    title: z.string(),
    description: z.string().optional(),
    topics: z.array(z.string()),
    referenceUrls: z.array(z.string()),
    questionCount: z.number(),
    estimatedDurationMinutes: z.number(),
    questions: z.array(
      z.object({
        questionText: z.string(),
        maxTimeSeconds: z.number(),
        targetBallpark: z.object({
          keyConcepts: z.array(z.string()),
          requiredCoverage: z.array(z.string()),
          idealExample: z.string().optional(),
          rubricNotes: z.string().optional(),
        }),
      })
    ),
  }),
  outputSchema: z.object({
    templateId: z.string(),
    title: z.string(),
    totalQuestions: z.number(),
    estimatedDurationMinutes: z.number(),
  }),
  execute: async ({ inputData }) => {
    const templateId = crypto.randomUUID()

    // 1. Insert template
    await db.insert(templates).values({
      id: templateId,
      userId: inputData.userId,
      title: inputData.title,
      description: inputData.description,
      topics: inputData.topics,
      referenceUrls: inputData.referenceUrls,
      questionCount: inputData.questionCount,
      estimatedDurationMinutes: inputData.estimatedDurationMinutes,
    })

    // 2. Insert all template questions
    if (inputData.questions.length > 0) {
      await db.insert(templateQuestions).values(
        inputData.questions.map((q, idx) => ({
          id: crypto.randomUUID(),
          templateId,
          orderIndex: idx,
          questionText: q.questionText,
          targetBallpark: q.targetBallpark as TargetBallpark,
          maxTimeSeconds: q.maxTimeSeconds || 120,
        }))
      )
    }

    return {
      templateId,
      title: inputData.title,
      totalQuestions: inputData.questions.length,
      estimatedDurationMinutes: inputData.estimatedDurationMinutes,
    }
  },
})

export const templateGenerationWorkflow = createWorkflow({
  id: 'template-generation-workflow',
  inputSchema: z.object({
    userId: z.string(),
    title: z.string(),
    description: z.string().optional(),
    topics: z.array(z.string()),
    referenceUrls: z.array(z.string()),
    questionCount: z.number().default(10),
  }),
  outputSchema: z.object({
    templateId: z.string(),
    title: z.string(),
    totalQuestions: z.number(),
    estimatedDurationMinutes: z.number(),
  }),
})
  .then(synthesizeQuestionBankStep)
  .then(persistTemplateStep)

templateGenerationWorkflow.commit()
