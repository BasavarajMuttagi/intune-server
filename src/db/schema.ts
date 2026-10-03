import { sql, relations } from 'drizzle-orm'
import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core'

export interface TargetBallpark {
  keyConcepts: string[]
  requiredCoverage: string[]
  idealExample?: string
  rubricNotes?: string
}

export interface QuestionEvaluationItem {
  questionId: string
  score: number // 0 - 100
  matchedBallparks: string[]
  missedPoints: string[]
  feedback: string
  timeSpentSeconds: number
}

export interface TranscriptTurn {
  speaker: 'interviewer' | 'candidate'
  text: string
  timestamp: number
  questionIndex: number
  matchedScore?: number
}

export interface ActionableSummary {
  strengths: string[]
  weaknesses: string[]
  keyRecommendations: string[]
}

// ==========================================
// 1. Templates Table
// ==========================================
export const templates = sqliteTable(
  'templates',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('user_id').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    topics: text('topics', { mode: 'json' }).$type<string[]>().notNull(),
    referenceUrls: text('reference_urls', { mode: 'json' }).$type<string[]>().notNull(),
    questionCount: integer('question_count').notNull().default(10),
    estimatedDurationMinutes: integer('estimated_duration_minutes').notNull().default(20),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index('templates_user_id_idx').on(table.userId),
    index('templates_created_at_idx').on(table.createdAt),
  ]
)

// ==========================================
// 2. Template Questions Table
// ==========================================
export const templateQuestions = sqliteTable(
  'template_questions',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    templateId: text('template_id')
      .notNull()
      .references(() => templates.id, { onDelete: 'cascade' }),
    orderIndex: integer('order_index').notNull(),
    questionText: text('question_text').notNull(),
    targetBallpark: text('target_ballpark', { mode: 'json' }).$type<TargetBallpark>().notNull(),
    maxTimeSeconds: integer('max_time_seconds').notNull().default(120),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .notNull(),
  },
  (table) => [
    index('template_questions_template_id_idx').on(table.templateId),
    index('template_questions_order_idx').on(table.orderIndex),
  ]
)

// ==========================================
// 3. Interview Sessions Table
// ==========================================
export const interviewSessions = sqliteTable(
  'interview_sessions',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    templateId: text('template_id')
      .notNull()
      .references(() => templates.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    status: text('status', {
      enum: ['pending', 'active', 'paused', 'completed', 'abandoned'],
    })
      .notNull()
      .default('pending'),
    livekitRoomName: text('livekit_room_name').notNull(),
    currentQuestionIndex: integer('current_question_index').notNull().default(0),
    startedAt: integer('started_at', { mode: 'timestamp' }),
    endedAt: integer('ended_at', { mode: 'timestamp' }),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .notNull(),
  },
  (table) => [
    index('interview_sessions_user_id_idx').on(table.userId),
    index('interview_sessions_template_id_idx').on(table.templateId),
    index('interview_sessions_status_idx').on(table.status),
    index('interview_sessions_created_at_idx').on(table.createdAt),
  ]
)

// ==========================================
// 4. Evaluations Table
// ==========================================
export const evaluations = sqliteTable(
  'evaluations',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    sessionId: text('session_id')
      .notNull()
      .unique()
      .references(() => interviewSessions.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    templateId: text('template_id')
      .notNull()
      .references(() => templates.id, { onDelete: 'cascade' }),
    overallScore: integer('overall_score').notNull(), // 0 - 100
    technicalScore: integer('technical_score').notNull(), // 0 - 100
    communicationScore: integer('communication_score').notNull(), // 0 - 100
    confidenceScore: integer('confidence_score').notNull(), // 0 - 100
    questionEvaluations: text('question_evaluations', { mode: 'json' })
      .$type<QuestionEvaluationItem[]>()
      .notNull(),
    transcript: text('transcript', { mode: 'json' })
      .$type<TranscriptTurn[]>()
      .notNull(),
    actionableSummary: text('actionable_summary', { mode: 'json' })
      .$type<ActionableSummary>()
      .notNull(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .default(sql`(unixepoch())`)
      .notNull(),
  },
  (table) => [
    index('evaluations_user_id_idx').on(table.userId),
    index('evaluations_session_id_idx').on(table.sessionId),
    index('evaluations_template_id_idx').on(table.templateId),
    index('evaluations_created_at_idx').on(table.createdAt),
  ]
)

// ==========================================
// Relations
// ==========================================
export const templatesRelations = relations(templates, ({ many }) => ({
  questions: many(templateQuestions),
  sessions: many(interviewSessions),
  evaluations: many(evaluations),
}))

export const templateQuestionsRelations = relations(templateQuestions, ({ one }) => ({
  template: one(templates, {
    fields: [templateQuestions.templateId],
    references: [templates.id],
  }),
}))

export const interviewSessionsRelations = relations(interviewSessions, ({ one }) => ({
  template: one(templates, {
    fields: [interviewSessions.templateId],
    references: [templates.id],
  }),
  evaluation: one(evaluations, {
    fields: [interviewSessions.id],
    references: [evaluations.sessionId],
  }),
}))

export const evaluationsRelations = relations(evaluations, ({ one }) => ({
  session: one(interviewSessions, {
    fields: [evaluations.sessionId],
    references: [interviewSessions.id],
  }),
  template: one(templates, {
    fields: [evaluations.templateId],
    references: [templates.id],
  }),
}))

export type Template = typeof templates.$inferSelect
export type NewTemplate = typeof templates.$inferInsert
export type TemplateQuestion = typeof templateQuestions.$inferSelect
export type NewTemplateQuestion = typeof templateQuestions.$inferInsert
export type InterviewSession = typeof interviewSessions.$inferSelect
export type NewInterviewSession = typeof interviewSessions.$inferInsert
export type Evaluation = typeof evaluations.$inferSelect
export type NewEvaluation = typeof evaluations.$inferInsert
