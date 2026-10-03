# Intune Server (`intune-server`)

> Autonomous, low-latency AI interview preparation and simulation engine powered by **Hono**, **Mastra AI**, **LiveKit WebRTC**, **Deepgram**, **Upstash Redis**, and **Turso / Drizzle ORM**.

---

## 🚀 Features

- **Dynamic Template & Question Bank Synthesis**: Automatically generates custom mock interview question banks from topics and reference documentation with hidden semantic grading ballparks.
- **Real-Time WebRTC Voice Transport**: Millisecond-level voice conversation powered by **LiveKit** with Voice Activity Detection (VAD) and barge-in / interruption handling.
- **Ultra-Fast STT & TTS**: Streaming speech-to-text via **Deepgram** (`flux-general-en`) and natural voice synthesis via Deepgram (`aura-2-asteria-en`).
- **Intelligence & Memory Layer**: **Mastra Agent** powered by **Google Gemini 3.5 Flash Lite** with native **Upstash Redis** thread memory.
- **Adaptive "First Trigger Wins" Progression**: Real-time evaluation advancing questions upon $\ge 80\%$ ballpark match, time-box exhaustion, or probing on incomplete answers.
- **High-Throughput Ephemeral Buffering**: Turn-by-turn logs and active session states live in **Upstash Redis**, with single bulk write persistence to **Turso DB** on completion.
- **Post-Session Analytics & Scorecards**: In-depth grading across technical depth, communication clarity, confidence, and actionable recommendations.

---

## 🛠️ Tech Stack

| Layer | Technology |
| :--- | :--- |
| **API & Gateway** | [Hono](https://hono.dev/) on Node.js / Serverless |
| **Authentication** | [Clerk](https://clerk.com/) |
| **Real-Time Voice & WebRTC** | [LiveKit](https://livekit.io/) (`@mastra/livekit`, `@livekit/agents`) |
| **Speech-to-Text & Text-to-Speech** | [Deepgram](https://deepgram.com/) (`@livekit/agents-plugin-deepgram`) |
| **AI Orchestration & Agents** | [Mastra AI](https://mastra.ai/) (`@mastra/core`, `mastra`) |
| **LLM Provider** | [Google Gemini](https://ai.google.dev/) (`gemini-3.5-flash-lite`) |
| **Ephemeral Cache & Agent Memory** | [Upstash Redis](https://upstash.com/) (`@upstash/redis`, `@mastra/redis`) |
| **Relational Database & ORM** | [Turso / LibSQL](https://turso.tech/) + [Drizzle ORM](https://orm.drizzle.team/) |

---

## 📁 Project Structure

```text
├── drizzle/                      # Generated SQL database migrations
├── src/
│   ├── db/
│   │   ├── index.ts              # Turso / LibSQL client & Drizzle instance
│   │   └── schema.ts             # Drizzle schemas (templates, questions, sessions, evaluations)
│   ├── lib/
│   │   ├── redis.ts              # Upstash Redis client & session caching helpers
│   │   └── voice-agent-config.ts # Deepgram STT & TTS configurations
│   ├── middleware/
│   │   └── auth.ts               # Clerk authentication middleware
│   ├── mastra/
│   │   ├── index.ts              # Global Mastra instance & storage registration
│   │   ├── agents/               # Mastra Interviewer Agents
│   │   ├── tools/                # Mastra Tools (skipQuestion, requestHint, advanceQuestion)
│   │   └── workflows/            # Template generation & post-session evaluation workflows
│   └── index.ts                  # Main Hono app & route registry
├── drizzle.config.ts             # Drizzle Kit configuration (Turso dialect)
├── ARCHITECTURE.md               # Complete architectural & technical specification
├── package.json
└── tsconfig.json
```

---

## ⚙️ Environment Variables

Create a `.env` file in the root directory matching `.env.example`:

```env
PORT=3000

# Turso / LibSQL Database Credentials
DATABASE_URL=
TOKEN=

# Clerk Authentication
CLERK_PUBLISHABLE_KEY=pk_test_...
CLERK_SECRET_KEY=sk_test_...

# LiveKit Local / Cloud Configuration
LIVEKIT_URL=wss://...
LIVEKIT_API_KEY=...
LIVEKIT_API_SECRET=...

# Voice & AI Providers
DEEPGRAM_API_KEY=...
GOOGLE_API_KEY=...

# Upstash Redis (Ephemeral Store & Memory)
UPSTASH_REDIS_REST_URL=https://...
UPSTASH_REDIS_REST_TOKEN=...
```

---

## 📦 Getting Started

### 1. Install Dependencies
```bash
npm install
```

### 2. Database Migrations (Turso / Drizzle)
Generate migrations and push schema to Turso:
```bash
# Generate SQL migrations
npm run db:generate

# Push schema directly to Turso DB
npm run db:push

# Open Drizzle Studio UI (optional)
npm run db:studio
```

### 3. Run Development Server
```bash
npm run dev
```

### 4. Build for Production
```bash
npm run build
npm start
```

---

## 📖 Documentation Reference

For detailed architectural diagrams, state machine specifications, and LiveKit audio turn breakdowns, see [ARCHITECTURE.md](file:///Users/basavarajmuttagi/Desktop/Agentic%20Ai%20Projects/intune-server/ARCHITECTURE.md).
