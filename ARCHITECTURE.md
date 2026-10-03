# System Architecture & Technical Specification (`intune-server`)

The **Intune Server** is an autonomous, low-latency AI technical interview preparation and simulation engine. It combines real-time WebRTC media streaming, deterministic state management, guardrails, in-memory ephemeral buffering, and post-session evaluation workflows.

---

## 1. System Topology & Component Interactions

```mermaid
flowchart TB
    subgraph ClientLayer["1. Client Layer (Frontend / WebRTC)"]
        UI["Candidate Web App (Next.js / React)"]
    end

    subgraph APILayer["2. API & Control Plane (Hono)"]
        Auth["Clerk JWT Authentication"]
        TRoutes["/api/templates (CRUD & Synthesis)"]
        SRoutes["/api/sessions (Token, Lifecycle & WebRTC Bridge)"]
        ERoutes["/api/evaluations (Scorecards & History)"]
    end

    subgraph MediaLayer["3. Real-Time Media & Voice Pipeline (LiveKit)"]
        LKRoom["LiveKit WebRTC Audio Room"]
        STT["Deepgram STT (flux-general-en / speech-to-text)"]
        TTS["Deepgram TTS (aura-2-asteria-en / text-to-speech)"]
        VAD["LiveKit Turn Detection & Dynamic Endpointing"]
    end

    subgraph MastraLayer["4. AI Agent & Reasoning Engine (Mastra AI)"]
        InterviewerAgent["Voice Interviewer Agent (Google Gemini 3.5 Flash Lite)"]
        Tools["Mastra Tools (skipQuestion, requestHint, advanceQuestion)"]
        TemplateWF["Template Synthesis Workflow (Gemini Web Grounding)"]
        EvalWF["Post-Session Scoring & Evaluation Workflow"]
    end

    subgraph EphemeralLayer["5. Ephemeral In-Memory Layer (Upstash Redis)"]
        RedisMemory["Mastra Memory Thread: threadId = sessionId"]
        RedisState["Session State Hash: session:{sessionId}:state"]
        RedisHeartbeat["Heartbeat TTL Key: session:{sessionId}:heartbeat"]
    end

    subgraph StorageLayer["6. Persistent Database Layer (Turso / LibSQL + Drizzle ORM)"]
        Drizzle["Drizzle ORM"]
        T_Templates[("templates")]
        T_Questions[("template_questions")]
        T_Sessions[("interview_sessions")]
        T_Evaluations[("evaluations")]
    end

    %% Connections
    UI <-->|REST API + Clerk Auth| Auth
    Auth --> TRoutes & SRoutes & ERoutes
    UI <-->|WebRTC Audio Stream| LKRoom

    TRoutes -->|Run Synthesis| TemplateWF
    TemplateWF -->|Persist Template & Questions| Drizzle

    SRoutes -->|Mint WebRTC Token| LKRoom
    SRoutes -->|Initialize Session State| RedisState
    SRoutes -->|Create Active Session Row| Drizzle

    LKRoom -->|Microphone Stream| STT
    STT -->|Transcribed Turn| InterviewerAgent
    InterviewerAgent <-->|Read / Write Conversation History| RedisMemory
    InterviewerAgent -->|Execute State Actions| Tools
    Tools -->|Update currentQuestionIndex| RedisState
    InterviewerAgent -->|Stream Generated Text Response| TTS
    TTS -->|Synthesized Voice Stream| LKRoom

    SRoutes -->|POST /api/sessions/:id/end| EvalWF
    EvalWF -->|Read Full Transcript| RedisMemory
    EvalWF -->|Read Questions & Hidden Target Ballparks| Drizzle
    EvalWF -->|Single Bulk Write Scorecard| Drizzle
    EvalWF -.->|Purge Ephemeral Keys| RedisMemory & RedisState

    Drizzle --> T_Templates & T_Questions & T_Sessions & T_Evaluations
```

---

## 2. Core Architectural Roles & Separation of Concerns

| Component | Technology | Primary Responsibilities |
| :--- | :--- | :--- |
| **Control Plane & REST API** | **Hono** | User authentication via Clerk, template management, issuing signed LiveKit room tokens, session start/end endpoints, and serving scorecards. |
| **Real-Time Media Transport** | **LiveKit** | WebRTC low-latency audio transport, speech endpointing, barge-in (stopping audio playback when the candidate speaks over the AI). |
| **Speech-to-Text & Text-to-Speech** | **Deepgram** | Fast streaming transcription (`flux-general-en`) and natural low-latency voice synthesis (`aura-2-asteria-en`). |
| **Intelligence & LLM Brain** | **Mastra AI** | Technical interviewer persona, question-to-question pacing, evaluating candidate answers against hidden grading rubrics, and executing tools. |
| **Ephemeral Session & Memory Store** | **Upstash Redis** | Sub-millisecond turn logging via `@mastra/redis` and lightweight interview state tracking (`currentQuestionIndex`, timers, heartbeats). |
| **Persistent Relational Database** | **Turso / LibSQL** | Storing templates, question banks with hidden target ballparks, past sessions, and finalized evaluation reports via **Drizzle ORM**. |

---

## 3. Database Schema Design (Turso / Drizzle ORM)

All relational models are defined in `src/db/schema.ts`:

### Tables

1. **`templates`**: Custom mock interview templates created by users.
   - `id` (text, primary key, UUID)
   - `user_id` (text, Clerk User ID, indexed)
   - `title` (text), `description` (text)
   - `topics` (json: `string[]`)
   - `reference_urls` (json: `string[]`)
   - `question_count` (integer, default 10)
   - `estimated_duration_minutes` (integer, default 20)
   - `created_at`, `updated_at` (timestamps)

2. **`template_questions`**: Ordered questions belonging to a template.
   - `id` (text, primary key, UUID)
   - `template_id` (text, foreign key $\rightarrow$ `templates.id` ON DELETE CASCADE, indexed)
   - `order_index` (integer, indexed)
   - `question_text` (text)
   - `target_ballpark` (json: `{ keyConcepts: string[], requiredCoverage: string[], idealExample?: string, rubricNotes?: string }`)
   - `max_time_seconds` (integer, default 120)
   - `created_at` (timestamp)

3. **`interview_sessions`**: Session attempts.
   - `id` (text, primary key, UUID)
   - `template_id` (text, foreign key $\rightarrow$ `templates.id` ON DELETE CASCADE, indexed)
   - `user_id` (text, Clerk User ID, indexed)
   - `status` (`'pending' | 'active' | 'paused' | 'completed' | 'abandoned'`, indexed)
   - `livekit_room_name` (text)
   - `current_question_index` (integer, default 0)
   - `started_at`, `ended_at`, `created_at` (timestamps)

4. **`evaluations`**: Final scorecards persisted upon session completion.
   - `id` (text, primary key, UUID)
   - `session_id` (text, unique, foreign key $\rightarrow$ `interview_sessions.id` ON DELETE CASCADE, indexed)
   - `user_id` (text, Clerk User ID, indexed)
   - `template_id` (text, foreign key $\rightarrow$ `templates.id` ON DELETE CASCADE, indexed)
   - `overall_score`, `technical_score`, `communication_score`, `confidence_score` (integers 0–100)
   - `question_evaluations` (json: array of per-question scores, matched ballparks, missed points, feedback)
   - `transcript` (json: full chronological speaker turns)
   - `actionable_summary` (json: `{ strengths: string[], weaknesses: string[], keyRecommendations: string[] }`)
   - `created_at` (timestamp)

---

## 4. Ephemeral State & Redis Key Namespaces

During active voice calls, all state reads/writes hit **Upstash Redis** to avoid relational database write contention:

| Key Pattern | Type | Content / Purpose |
| :--- | :--- | :--- |
| `session:{sessionId}:state` | String (JSON) | Active state: `{ currentQuestionIndex, currentQuestionStartedAt, totalQuestions, status }` |
| `session:{sessionId}:heartbeat` | String (Timestamp) | Ping with 300s TTL. Refreshed periodically by the connected client. |
| Mastra Thread Keys (`@mastra/redis`) | Redis Hashes/Lists | Managed automatically by Mastra Memory for `threadId: sessionId` (recent conversational turns). |

---

## 5. Voice Turn Execution & State Machine

### The "First Trigger Wins" Progression Logic:
1. **Trigger A (Ballpark Match $\ge 80\%$)**: When Mastra evaluates that the candidate covered the core conceptual criteria for the active question, the agent acknowledges the explanation and calls `advanceQuestionTool` to move to `currentQuestionIndex + 1`.
2. **Trigger B (Max Time-Box Exhaustion)**: If `Date.now() - currentQuestionStartedAt >= maxTimeSeconds` (e.g. 120s), the agent delivers a polite transition and advances.
3. **Trigger C (Confirmed Skip)**: When candidate requests to skip, the agent asks for verbal confirmation. Upon confirmation, `skipQuestionTool` increments the index.
4. **Trigger D (Probing Loop)**: If the candidate's answer is incomplete, vague, or off-target and time remains, the interviewer delivers a focused follow-up prompt rather than advancing.

---

## 6. Jev Classifiers, Semantic Evaluation & Security Guardrails

Mastra leverages **Jev** (`typesafe/jev-latest` / fast decision primitives) as a dedicated **System 1 evaluation model**. Unlike generative models that output unstructured text, Jev models are trained with Reinforcement Learning for Calibrated Decisions (RLCD) to return structured, bounded probabilities:

1. **Semantic Intent Classification (`Choice` Primitive)**:
   - Evaluates candidate utterances semantically rather than relying on brittle keyword matching.
   - Categorizes turns into `answering`, `request_skip`, `request_hint`, `request_clarification`, `thinking_pause`, or `adversarial_injection`.
2. **Adversarial Prompt Injection Interception (`Boolean` Primitive)**:
   - Evaluates transcripts before generative LLM execution to intercept prompt injections, jailbreak attempts, or rubric exfiltration before processing.
3. **Calibrated Ballpark Match Scoring (`Score` Primitive)**:
   - Evaluates candidate answers against the hidden `TargetBallpark` rubric (`keyConcepts`, `requiredCoverage`, and `idealExample`).
   - Computes a continuous alignment score ($0-100\%$), triggering question progression when coverage $\ge 80\%$.
4. **Verbal Intent Confirmation**:
   - High-impact state transitions (such as skipping a question) require candidate confirmation before executing state-mutating tools.
5. **Hidden Rubric Secrecy**:
   - Target Ballparks are stored securely in Turso DB and only exposed to backend evaluation workflows; candidate-facing API endpoints strip all rubrics.
