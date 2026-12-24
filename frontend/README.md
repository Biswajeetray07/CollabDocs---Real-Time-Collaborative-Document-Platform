# CollabDocs: frontend

The web app of [CollabDocs](../README.md): the live editor, the roadmap board and every other screen.

**Built with:** React 19, TypeScript, Vite, Tailwind CSS 4, TipTap, Yjs, React Flow, TanStack Query and React Router.

## How the code is organised

| Where | What is there |
|---|---|
| `src/app/` | Routing, page guards and error pages |
| `src/components/` | Shared interface components |
| `src/features/` | One folder per feature, with its screens, API calls and logic |
| `src/lib/` | Small shared helpers |

Some features to start with:

| Feature | What it does |
|---|---|
| `editor/` | The text editor: live session, cursors, suggested edits, Word and Markdown export |
| `roadmap/` | The visual board, with teammates' pointers and drags shown live |
| `paper/` | Citations, BibTeX, equations, numbering and LaTeX export |
| `resume/` | Structured entries, quality checks and hiding private details from the AI |
| `assistant/` | The AI panel, live drafts and saved chats |
| `realtime/` | The shared Socket.IO connection and its status |

**Two kinds of data:** the text of an open document lives in Yjs, so edits show at once and merge with other people's. Data loaded from the API, such as folders, members and comments, is kept by TanStack Query.

## Run it

Start the [backend](../backend/README.md) first. The development server passes `/api` and live connections on to `http://localhost:5000`.

```bash
npm ci
npm run dev                 # http://localhost:5173
```

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Starts the development server |
| `npm run lint` | Checks the code with ESLint |
| `npx vitest run` | Runs the tests |
| `npm run build` | Checks the types and builds into `dist/` |

In production the backend serves the built files, so the app and the API share one address.
