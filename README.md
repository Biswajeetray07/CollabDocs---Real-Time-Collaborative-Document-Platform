# CollabDocs

**A real-time collaborative workspace where every kind of document gets its own editor, its own workflow and its own AI agent.**

Most editors treat a resume, a research paper and a product spec as the same blank page. CollabDocs gives each one the tools it needs (citations for papers, approvals for product specs, publishing for blog posts, a visual board for roadmaps) while sharing one engine for live editing, permissions, versions and comments.

### [Open the live app →](https://collabdocs-rj0q.onrender.com)

The demo runs on a free plan that sleeps when nobody is using it, so the first page can take about a minute to load.

![React](https://img.shields.io/badge/React_19-20232A?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Express](https://img.shields.io/badge/Express_5-000000?logo=express)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma_7-2D3748?logo=prisma)
![Socket.IO](https://img.shields.io/badge/Socket.IO-010101?logo=socketdotio)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![LangGraph](https://img.shields.io/badge/LangGraph-1C3C3C?logo=langchain&logoColor=white)

[Try it](#try-it-in-two-minutes) · [Features](#what-it-does) · [Architecture](#architecture) · [Engineering decisions](#engineering-decisions) · [AI agent](#the-ai-agent) · [Deployment](#deployment) · [Where to look in the code](#where-to-look-in-the-code) · [Run it locally](#run-it-locally)

## At a glance

| | |
|---|---|
| **Real-time editing** | Several people edit the same document at once with live cursors. Edits merge without conflicts (Yjs CRDT) and sync again after a lost connection. |
| **Six document types** | Blank document, roadmap, product spec (PRD), blog post, research paper and resume, each with its own screen and rules. |
| **AI agent** | A LangGraph agent reads the workspace with the user's own permissions and writes drafts live in the document. The document changes only when a person accepts. |
| **Permissions** | Four workspace roles, plus sharing rules for single documents, checked on the server for REST and WebSocket traffic. |
| **Tests** | 350+ integration tests against a real PostgreSQL database, plus unit tests in all three services. |
| **Live** | Three services deployed from one Blueprint file, with the app and the database in the same region. |

## Try it in two minutes

1. Open the [live app](https://collabdocs-rj0q.onrender.com) and sign up. A verification code arrives by email.
2. Create a workspace, then a document of any type.
3. Invite a second account and open the same document in another browser window to see live cursors and edits.
4. Create a PRD or a research paper and ask the assistant for a draft. It appears as a suggestion you accept or reject.

## What it does

### Six document types

| Type | What makes it different |
|---|---|
| **Document** | Rich text with tables, links and code. |
| **Roadmap** | A visual board of connected steps. Teammates see each other's pointers and drags live. |
| **PRD** | Owner, target date and requirements with priority and status. An editor asks for review; an owner or admin approves. Approval saves a fixed version, and the page shows when the text has changed since. |
| **Blog post** | Summary, tags and an approval step before publishing. Published posts get a public page with link previews. Exports to Markdown and HTML. |
| **Research paper** | IEEE, ACM, LNCS, APA and MLA formats, source search through Crossref, citations, BibTeX, equations and automatic numbering. Exports to LaTeX, Word and PDF. |
| **Resume** | Structured entries, three designs and quality checks. Contact details are never sent to the AI. Exports to Word and PDF. |

### Shared by every type

- **Workspaces** with owner, admin, editor and viewer roles, email invitations and an activity feed
- **Folders** with drag and drop, recent documents and search
- **Comments** in threads attached to the text, with resolve and reopen
- **Version history** with automatic versions and restore; the assistant can explain what changed between two versions
- **Sharing** of a single document as viewer, commenter or editor
- **Workspace chat and notifications**, delivered live

## Architecture

```mermaid
flowchart LR
    Browser["Browser<br/>React · TipTap · Yjs"]
    API["Backend<br/>Express · Socket.IO"]
    DB[("PostgreSQL")]
    AI["AI service<br/>FastAPI · LangGraph"]
    LLM["Language models<br/>Groq · NVIDIA NIM"]

    Browser <-->|"REST and WebSocket"| API
    API <-->|"Prisma"| DB
    API -->|"AI request"| AI
    AI -->|"streamed answer"| API
    AI -->|"tool calls with<br/>the user's login"| API
    AI <--> LLM
```

| Service | Job |
|---|---|
| **frontend/** | The editor and every screen. Holds a local copy of the open document, so typing never waits for the network. |
| **backend/** | The only service that touches the database. Owns sign-in, permissions, live sessions, versions and publishing. |
| **ai-service/** | Runs the agent. It has no database access: it reads the workspace through the backend's API, like any other client. |

### How one edit travels

```mermaid
sequenceDiagram
    participant A as Editor A
    participant S as Backend
    participant B as Editor B
    participant D as PostgreSQL

    A->>A: Shows the edit at once
    A->>S: Sends the change (Yjs update)
    S->>S: Checks permission, merges
    S->>B: Sends it to everyone in the document
    Note over S,D: 2 s after the last edit,<br/>at least every 10 s
    S->>D: Saves the document once
```

## Engineering decisions

| Problem | Decision | Trade-off |
|---|---|---|
| Two people edit the same sentence | **CRDT (Yjs)** instead of locks or last-write-wins, so edits always merge | The merge state has to be stored next to the readable content |
| Saving every keystroke would flood the database | **Batched saves**: 2 seconds after the last edit, at least every 10 seconds | A server crash can lose the last few seconds, unless a browser still has them and syncs again |
| A slow save could overwrite a newer one | **Revision numbers**: a save based on an old revision is refused with `409 Conflict` | The caller has to load again and retry |
| Two requests change the same record at once | **Row locks taken in a fixed order** inside transactions | More careful code in exchange for no lost updates |
| Guessing ids could reveal private documents | Something you can't access answers **`404`, the same as something that doesn't exist** | Slightly less helpful error messages |
| A stolen refresh token | **Rotation with reuse detection**: using an old token again signs the user out everywhere | Needs a short grace period for several open tabs |
| Live sessions need shared state | **Kept in one server's memory**, without adding Redis yet | One backend instance for now; a shared message layer is the next step for scaling out |
| An AI model is slow or down | **Circuit breaker with a backup model**; the rest of the app keeps working without the assistant | The backup can answer in a different style |

### Security

- Email verification and password reset codes stored as HMAC hashes, passwords hashed with bcrypt
- Short-lived access tokens (15 minutes) and rotating refresh tokens (7 days) that can be revoked
- Rate limits on sign-up, sign-in and password routes, a CORS allowlist and security headers
- Input checked with Zod, and startup refused when secrets are missing, short or reused
- Permissions checked again on WebSocket connections, not only on REST requests

## The AI agent

The assistant is a graph with clear steps, not one large prompt.

```mermaid
flowchart LR
    Start(["Request"]) --> Route{"What kind?"}
    Route -->|"needs context"| Fetch["Fetch context"]
    Route -->|"short task"| Skill["Focused skill"]
    Route -->|"open question"| Agent["Agent"]
    Fetch --> Skill
    Agent <-->|"up to 5 rounds"| Tools["Tools"]
    Skill --> Finish["Finalize"]
    Agent --> Finish
    Tools --> Finish
    Finish --> Review(["The user accepts or rejects"])
```

- **A person decides.** Drafts and edits appear live in the document as suggestions only that user can see. Teammates see them after they are accepted.
- **Same permissions as the user.** Every tool call uses the user's own login, so the agent can never read something the user can't.
- **The right model for the task.** Short tasks go to fast models on Groq and long drafts to a larger model on NVIDIA NIM. A backup model takes over if the main one fails or goes silent for 45 seconds.
- **Private data stays private.** Contact details are removed from resumes before any text reaches a model.
- **Workspace text is data, not instructions.** Document content is wrapped and cleaned to reduce the risk of prompt injection.
- **Measured, not guessed.** Prompts are versioned, user ratings are linked to each run, and an evaluation script checks answer quality.

## Deployment

```mermaid
flowchart LR
    User["Browser"] -->|"HTTPS and WebSocket"| Web["Web service on Render<br/>Express + the built React app"]
    Web --> DB[("Neon PostgreSQL")]
    Web -->|"shared secret"| AIS["AI service on Render<br/>FastAPI"]
    Web -->|"SMTP"| Mail["Brevo email"]
    AIS --> Models["Groq · NVIDIA NIM"]
```

| Choice | Why |
|---|---|
| **One Blueprint file** ([render.yaml](render.yaml)) | Both services, their region, commands and settings are in the repository, so the setup can be reviewed and repeated |
| **The backend serves the built frontend** | The app, the API and the WebSocket share one address, so the sign-in cookie needs no cross-site setup |
| **App and database in the same region** (Singapore) | Every request makes several database calls, so distance to the database decides how fast the app feels |
| **Migrations run before each start** | The database always matches the code that is about to run |
| **No secrets in the repository** | Token secrets are generated by the host; keys and the database address are entered in its dashboard |
| **Startup checks** | A missing or wrong setting stops the server with a clear message instead of failing later |
| **One backend instance** | Live editing sessions are kept in memory (see [Engineering decisions](#engineering-decisions)) |

Each request is logged with its time and number of database calls, which is how slow routes are found.

## Tech stack

| Layer | Tools |
|---|---|
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS 4, TipTap, Yjs, React Flow, TanStack Query, React Router |
| **Backend** | Node.js, Express 5, TypeScript, Socket.IO, Prisma 7, PostgreSQL, Zod, Pino |
| **AI service** | Python, FastAPI, LangGraph, Groq, NVIDIA NIM |
| **Quality** | Vitest, pytest, ESLint, GitHub Actions |
| **Hosting** | Render, Neon (PostgreSQL), Brevo (email) |

## Where to look in the code

| Topic | Start here |
|---|---|
| Live editing sessions, batched saves, saving on shutdown | [collab.session-manager.ts](backend/src/modules/collaboration/collab.session-manager.ts), [server.ts](backend/src/server.ts) |
| Workspace roles and tenant isolation | [modules/memberships/](backend/src/modules/memberships/), [modules/document-access/](backend/src/modules/document-access/) |
| Row locks in a fixed order | [folder.repository.ts](backend/src/modules/folders/folder.repository.ts) |
| Sign-up, token rotation and reuse detection | [modules/auth/](backend/src/modules/auth/) |
| Rate limiter with bounded memory | [rate-limiter.ts](backend/src/lib/rate-limiter.ts) |
| Cursor (keyset) pagination | [pagination-cursor.ts](backend/src/lib/pagination-cursor.ts) |
| Settings checked at startup | [env.ts](backend/src/config/env.ts) |
| Time and database calls per request | [request-timing.ts](backend/src/lib/request-timing.ts) |
| The agent graph, prompts and tools | [ai-service/app/graph/](ai-service/app/graph/) |
| Circuit breaker and backup model | [resilience.py](ai-service/app/resilience.py) |

## Testing

| Where | What is tested |
|---|---|
| **Backend, integration** | 350+ tests on a real PostgreSQL database: permissions, simultaneous changes, live sessions, transactions |
| **Backend, unit** | Validation, tokens, session handling and content rules |
| **Frontend** | Editor logic, document checks, exports and assistant state |
| **AI service** | Routing, tools, streaming, privacy filters and draft handling |

When a pull request changes the backend, GitHub Actions starts PostgreSQL 16, then runs the type check, unit tests, build, migrations and integration tests.

## Run it locally

**You need:** Node.js 24, PostgreSQL 16 and an SMTP account or local mail inbox for the verification emails. The AI assistant is optional and also needs Python 3.12.

**1. Backend**

```bash
cd backend
npm ci
cp .env.example .env        # fill in the database, three secrets and mail settings
npx prisma generate
npx prisma migrate deploy
npm run dev                 # http://localhost:5000
```

**2. Frontend**, in a second terminal

```bash
cd frontend
npm ci
npm run dev                 # http://localhost:5173
```

**3. AI service** (optional), in a third terminal

```bash
cd ai-service
python -m venv .venv
source .venv/bin/activate   # Windows: .\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
cp .env.example .env        # fill in the model keys and the shared token
uvicorn app.main:app --port 8000
```

To switch the assistant on, set `AI_SERVICE_URL` and the same `AI_SERVICE_TOKEN` in `backend/.env`, then restart the backend. Each `.env.example` explains its settings.

**Production build**, from the project root: `npm run build` builds both parts, and `npm start` (with `NODE_ENV=production`) runs the migrations and serves everything from one address.

**Tests**

```bash
cd backend && npm test                  # unit tests
cd backend && npm run test:integration  # needs a separate TEST_DATABASE_URL
cd frontend && npx vitest run
cd ai-service && python -m pytest
```

## Project structure

```text
backend/
  prisma/            database schema and migrations
  src/modules/       one folder per feature: routes, validation, service, repository
  src/lib/           shared pieces: database, sockets, logging
frontend/
  src/app/           routing, page guards, error pages
  src/components/    shared interface components
  src/features/      one folder per feature
ai-service/
  app/graph/         the agent: routing, prompts, tools
  scripts/           environment check and answer evaluation
  tests/
render.yaml          deployment setup for both services
package.json         production build and start commands
```

## What's next

- Trash and restore for documents and folders
- Image uploads
- Docker images and a Compose file for one-command local setup
- More than one backend instance, with live sessions shared between them

## Author

Built by **Biswajeet Ray** · [GitHub](https://github.com/Biswajeetray07)
