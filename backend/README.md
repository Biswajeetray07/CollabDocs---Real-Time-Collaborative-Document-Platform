# CollabDocs: backend

The API and live-editing server of [CollabDocs](../README.md). It is the only service that touches the database, and it decides who can see and change what.

**Built with:** Node.js, Express 5, TypeScript, Socket.IO, Yjs, Prisma 7, PostgreSQL and Zod.

## How the code is organised

Each feature has its own folder in `src/modules/`, and most follow the same path:

```text
routes → validator → controller → service → repository → PostgreSQL
```

| Part | Job |
|---|---|
| **routes, validator** | Addresses, sign-in checks and input checks |
| **controller** | Turns a request into a service call, and the result into a response |
| **service** | The rules: permissions, approvals, what happens next |
| **repository** | Database queries and transactions |

| Where | What is there |
|---|---|
| `src/modules/collaboration/` | Live editing: document sessions, merging edits, batched saves |
| `src/modules/auth/` | Sign-up, email codes, sessions and token rotation |
| `src/modules/assistant/` | The connection to the AI service, and saved AI chats |
| `src/modules/prd/`, `blog/`, `paper/`, `resume/` | Rules for single document types |
| `src/lib/` | Shared pieces: database, sockets, tokens, logging, rate limits |
| `prisma/` | Database schema and migrations |

## Run it

You need Node.js 24 and PostgreSQL.

```bash
npm ci
cp .env.example .env        # fill in the database, three secrets and mail settings
npx prisma generate
npx prisma migrate deploy
npm run dev                 # http://localhost:5000
```

[.env.example](.env.example) explains every setting. The AI assistant stays off until its two settings are filled in.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Starts the server and restarts it when code changes |
| `npm run typecheck` | Checks the types |
| `npm test` | Unit tests |
| `npm run test:integration` | Tests against a real PostgreSQL database |
| `npm run build` | Builds into `dist/` |
| `npm start` | Runs the build |

Integration tests change data, so set `TEST_DATABASE_URL` to a separate database. They refuse to run on a database that isn't on the approved list.
