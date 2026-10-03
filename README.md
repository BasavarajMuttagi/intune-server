# intune-server

Hono Node.js backend server with Clerk authentication.

## Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Environment Variables**:
   Create a `.env` file based on `.env.example`:
   ```bash
   cp .env.example .env
   ```
   Fill in your Clerk credentials from the [Clerk Dashboard](https://dashboard.clerk.com):
   ```env
   CLERK_PUBLISHABLE_KEY=pk_test_...
   CLERK_SECRET_KEY=sk_test_...
   PORT=3000
   ```

## Development

Run the development server with live reload:
```bash
npm run dev
```

Build for production:
```bash
npm run build
npm start
```

## API Endpoints

- `GET /` - Public welcome message
- `GET /health` - Health check status
- `GET /protected` - Protected route requiring a valid Clerk session token (Bearer token)
