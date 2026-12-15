# CollabDocs Backend Engineering Audit

**Audit date:** 2026-11-06
**Scope:** `backend/` working tree as it currently exists. Most modules are untracked in git; the audit covers the files on disk, not the committed history.
**Method:** Source inspection of every module, plus targeted empirical checks run outside the project (scratch scripts using the project's installed `express`, `jsonwebtoken`, `bcryptjs`, and a read of the installed `@prisma/client` runtime).
**Live database checks (read-only):** `prisma migrate status` (16/16 applied, up to date), `prisma migrate diff --from-config-datasource --to-schema` (empty), and a `pg_indexes` catalog query. These resolved DB-01.
**Not executed:** The test suite. The integration tests insert and `deleteMany` rows in the shared Neon database, which is outside this audit's no-destructive-operations rule. It needs explicit authorization to run.

### Classification legend

| Label | Meaning |
|---|---|
| **Confirmed bug** | Verified directly in the implementation (and empirically where noted). |
| **Potential issue** | Plausible, but needs reproduction or evidence not available during the audit. |
| **Architectural concern** | A design decision with real downsides, not necessarily incorrect. |
| **Missing feature** | Not implemented. Not automatically a bug. |
| **Improvement** | Non-critical suggestion. |

---

## 1. Executive Summary

The backend is in noticeably better shape than typical projects at this stage. Layering is consistent (routes → controller → service → repository). Tenant isolation is applied deliberately (404 for non-members). Most multi-step mutations run inside transactions with optimistic guards, and notification writes share the caller's transaction. `tsc --noEmit` passes cleanly.

The audit still found **no Critical issues**, but **six High-priority problems**:

1. **OTP brute-force protection is bypassable** (SEC-01). The 5-attempt limit is a check-then-increment race, and OTPs can be reissued without limit. Combined with zero rate limiting, the password-reset OTP is guessable at a much higher rate than intended, and any user's inbox can be flooded.
2. **Document-level restrictions do not apply to destructive metadata operations** (AUTHZ-01). A workspace EDITOR whose access to a document was restricted to VIEWER can still **delete**, rename, or move that document.
3. **A document editor can silently downgrade a peer editor** (AUTHZ-02). "Sharing" VIEWER/COMMENTER with a workspace EDITOR creates an override that *reduces* the target's access. Only an OWNER/ADMIN can undo it.
4. **Concurrent refresh logs users out** (AUTH-02). The 15-second grace window is defeated because the losing request clears the refresh cookie, which can delete the freshly rotated cookie in multi-tab use.
5. **Version-number collision retry never fires under Prisma 7** (DATA-01). `isVersionNumberConflict` reads `error.meta.target`, which the pg driver adapter does not populate, so concurrent checkpoints and restores surface as HTTP 500.
6. **No auth, user, or workspace tests exist** (TEST-01). The most security-sensitive module is the only major one with zero tests.

Medium-priority themes:

- Operations that commit successfully but report failure (email sent after commit throws a 500).
- Unmapped infrastructure errors (malformed JSON → 500).
- A user-enumeration oracle in invitations.
- Unsafe production defaults (`NODE_ENV` defaults to `development`).
- Folder-tree cycle risk under concurrent moves.
- Orphaned comments after folder or workspace deletion.
- `authenticate` running up to **7 times per request** (verified empirically).

---

## 2. Architecture Overview

**Stack:** Node (ESM) + TypeScript 7, Express 5, Prisma 7 with `@prisma/adapter-pg` over a `pg.Pool` (max 10), PostgreSQL (Neon), Zod 4, Socket.IO 4.8, pino, nodemailer, bcryptjs, jsonwebtoken, Vitest.

**Lifecycle (`src/server.ts`):**
1. `SELECT 1` fail-fast.
2. Verify the SMTP transporter (log-only on failure).
3. Create the HTTP server, then `initSocketServer`.
4. Listen.
5. On SIGINT/SIGTERM: `io.close()` (which also closes the HTTP server), then `prisma.$disconnect()` + `pool.end()`, with a 10-second forced exit.

**Layering:** Each module has `*.routes.ts` → `*.controller.ts` (auth guard, `sendSuccess`, `next(err)`) → `*.service.ts` (authorization + business rules) → `*.repository.ts` (Prisma only, optional `tx` client parameter) → `*.dto.ts` (explicit mappers). Validation runs through `validate` / `validateParams` / `validateQuery` middleware, which write to `res.locals` (body is also mirrored to `req.body`).

**Authorization model:**
- **Workspace role** (OWNER > ADMIN > EDITOR > VIEWER) is the baseline.
- **`DocumentAccess`** is a per-document override (VIEWER/COMMENTER/EDITOR) that takes precedence for EDITOR/VIEWER members.
- OWNER/ADMIN always resolve to `ADMINISTRATOR`. Their overrides stay dormant.
- `DocumentAccessService.resolveDocumentAccess` is the single capability resolver. It is used by content, versions, comments, and chat document references. It is **not** used by the document metadata service (see AUTHZ-01).

**Cross-module flows:**
- Membership removal/leave → deletes the user's overrides in that workspace (same transaction) → post-commit socket eviction from the chat room plus a `workspace:membership:revoked` event to `user:<id>`.
- Role change, ownership transfer, override changes, and invitations → a `Notification` row in the same transaction. Notifications are **not** pushed in real time.
- Chat: REST persists the message, then the emitter broadcasts to `workspace:<id>:chat`. Sockets join rooms via `chat:join` after a membership check.

**Real-time:** JWT handshake auth → personal room `user:<id>` → server-side disconnect at token `exp` → chat join/leave handlers. Single-instance in-memory adapter.

---

## 3. Critical and High-Priority Issues

### SEC-01 — OTP attempt limit is bypassable; OTP issuance and verification are unthrottled
- **Severity:** High · **Category:** Authentication / Abuse protection · **Status:** Confirmed bug (race) + Missing feature (rate limiting)
- **Files:**
  - `src/modules/auth/auth.service.ts`: `verifyEmail` (attempt check at ~L132, increment at ~L149), `resetPassword` (~L378, ~L395), `forgotPassword`, `resendVerification`
  - `src/modules/auth/auth.repository.ts`: `incrementVerificationAttempts`, `incrementPasswordResetAttempts`
- **Behavior:** The service reads `attempts`, checks `attempts >= maxAttempts`, compares the hash, then runs an unconditional `attempts: { increment: 1 }`. The check and the increment are not atomic. Every request whose read happens before the 5th increment commits gets a free guess. Separately, `POST /forgot-password` and `/resend-verification` can be called without limit, and each call creates a fresh OTP with a fresh 5-attempt budget. No endpoint has rate limiting.
- **Root cause:** The attempt limit is enforced at application level using read-then-write, and the issuance endpoints have no throttling.
- **Impact:**
  - The effective guesses per OTP rise from 5 to "however many requests land in the race window" (bounded by pool size and latency; realistically tens).
  - An attacker can loop `forgot-password` → burst of guesses → repeat against any known email. The 6-digit space (900,000 values) makes each cycle low-probability, but the loop is unbounded. A successful guess means **account takeover**, because `resetPassword` sets a new password.
  - Even without a successful guess, the endpoints allow unlimited **email flooding** of any registered address and SMTP quota exhaustion.
- **Reproduction:** Issue `forgot-password` for a victim. Fire ~50 concurrent `POST /api/auth/reset-password` with distinct OTP guesses. Observe more than 5 `"Invalid verification code"` responses before `"Too many failed attempts"` appears.
- **Fix:**
  1. Make the attempt consumption atomic: `updateMany({ where: { id, consumedAt: null, attempts: { lt: maxAttempts } }, data: { attempts: { increment: 1 } } })` **before** comparing, and reject when `count === 0`.
  2. Add per-email and per-IP throttling to `register`, `resend-verification`, `forgot-password`, `verify`, `reset-password`, and `login` (an in-process limiter is sufficient for the current single-instance deployment).
  3. Add a cooldown between OTP reissues.
- **Regression tests:** Concurrent wrong guesses never exceed `maxAttempts`. A burst of reissues is throttled. The correct OTP after lockout is rejected.

### AUTHZ-01 — Document delete, rename, and move ignore document-level overrides
- **Severity:** High · **Category:** Authorization · **Status:** Confirmed bug
- **File:** `src/modules/documents/document.service.ts`: `assertCanModifyDocuments` (~L48), `renameDocument`, `moveDocument`, `deleteDocument` (~L201–219)
- **Behavior:** These methods check only `membership.role !== VIEWER`. They never call `documentAccessService.resolveDocumentAccess`. Content (`document-content.service.ts`) and versions (`document-version.service.ts`) *do* use the resolver and require `canEdit`.
- **Root cause:** The metadata service predates or bypasses the central resolver.
- **Impact:**
  - A workspace EDITOR restricted to VIEWER on a document cannot edit its content, but **can delete it**. Deletion cascades content, versions, and access rows, and the service removes its comments: permanent data loss.
  - The same user can also rename or move the document.
  - The reverse inconsistency: a workspace VIEWER granted EDITOR on a document can edit the content but cannot rename it.
- **Reproduction:**
  1. OWNER sets a VIEWER override for workspace EDITOR `E` on document `D`.
  2. `E` calls `PUT /api/documents/D/content` → 403.
  3. `E` calls `DELETE /api/workspaces/W/documents/D` → 200, and the document is gone.
- **Fix:** Resolve effective access in `rename/move/delete` and require `canEdit`, or a stricter capability for delete if product rules require one. Decide explicitly whether a document-EDITOR override should allow rename/move, and apply that consistently.
- **Regression tests:** A restricted EDITOR is denied delete, rename, and move. A VIEWER with an EDITOR override gets the agreed behavior. OWNER/ADMIN are unaffected.
- **Related:** DATA-04 (folder deletion bypasses the same restriction for every document inside the folder).

### AUTHZ-02 — A document editor can downgrade a peer editor by "sharing"
- **Severity:** High · **Category:** Authorization · **Status:** Confirmed bug
- **File:** `src/modules/document-access/document-access.service.ts`: `setDocumentAccess` (~L298–306 target check), `assertCanShareDocument` (~L91–138)
- **Behavior:** A non-admin document editor may create an override with role VIEWER or COMMENTER for any workspace member who has no override yet. The only target restriction is "not OWNER/ADMIN". If the target is a **workspace EDITOR**, the new override wins in `resolveDocumentAccess`, so the target is reduced to VIEWER/COMMENTER on that document. Non-admin editors cannot update or remove overrides, so the victim cannot reverse it. The created notification reads "*granted you VIEWER access*".
- **Root cause:** "Share" is modelled as "create override" without checking that the new role is higher than the target's inherited role.
- **Impact:** Any editor can lock other editors out of editing any document. The notification wording disguises the downgrade.
- **Reproduction:** Workspace EDITOR `A` (no override) calls `PATCH /api/workspaces/W/documents/D/access/B {role:"VIEWER"}`, where `B` is a workspace EDITOR. `B` then gets 403 on `PUT /content`.
- **Fix:** For non-admin actors, reject when `requestedRole` is not strictly greater than the target's current effective role. Rank `VIEWER < COMMENTER < EDITOR`, mapping the inherited workspace EDITOR to EDITOR and VIEWER to VIEWER.
- **Regression tests:** Editor → peer-EDITOR share is rejected. Editor → workspace-VIEWER COMMENTER share still succeeds. Admin downgrade is still allowed. Existing tests cover only VIEWER targets (`document-access.test.ts` ~L1348–1410).

### AUTH-02 — The losing concurrent refresh request clears the rotated refresh cookie
- **Severity:** High · **Category:** Authentication / Reliability · **Status:** Confirmed bug
- **Files:** `src/modules/auth/auth.controller.ts`: `refresh` (catch block ~L131–135); `src/modules/auth/auth.service.ts`: `refreshSession` (grace window ~L243–261, rotation-lost branch ~L290–295)
- **Behavior:** When two requests present the same refresh token, one rotates it and returns `Set-Cookie: refreshToken=<new>`. The other throws `UnauthorizedError` (inside the grace window, or because the rotation was lost). The controller's `catch` then runs `res.clearCookie("refreshToken")` for **every** error. If the loser's response reaches the browser after the winner's, the browser deletes the new cookie.
- **Root cause:** The cookie clearing is unconditional. The grace-window branch was designed to tolerate concurrency, but the controller undoes that.
- **Impact:** Users with multiple tabs, or a client that fires parallel refreshes when an access token expires, are logged out on the next refresh. It also clears the cookie on transient database errors (503), logging users out during a database blip.
- **Reproduction:** Log in. Send two simultaneous `POST /api/auth/refresh` requests with the same cookie. Depending on response order, the cookie jar ends up empty.
- **Fix:** Clear the cookie only for definitive invalidation (bad signature, unknown session, reuse detected outside the grace window, expired). Do not clear it for the grace-window or lost-rotation branches or for non-auth errors. Typed error reasons, or a dedicated error subclass, make this explicit.
- **Regression tests:** Concurrent refresh leaves a valid cookie. A 503 during refresh does not clear the cookie. True reuse clears it.

### DATA-01 — Version-number collision retry is dead code under Prisma 7 driver adapters
- **Severity:** High · **Category:** Data integrity / Reliability · **Status:** **Resolved.** `isVersionNumberConflict` reads the adapter's `meta.driverAdapterError.cause.constraint`. Verified locally (reported by the user); repository collision tests pass.
- **File:** `src/modules/document-versions/document-version.repository.ts`: `isVersionNumberConflict` (~L69–89), used by `createVersion` and `restoreVersion`
- **Behavior:** The method requires `error.meta.target` to contain `documentId` and `versionNumber`. With `@prisma/adapter-pg`, the installed runtime (`node_modules/@prisma/client/runtime/client.js`) builds P2002 errors with `meta = { driverAdapterError, table? }`. There is **no `target`**. The predicate therefore always returns `false`, and the collision is rethrown.
- **Root cause:** The code relies on the Prisma ≤5 engine error shape.
- **Impact:** Two simultaneous checkpoints, or restores racing a checkpoint, produce an HTTP 500 instead of the intended retry. The data stays consistent (the unique index holds), but users see server errors and "Retry" logic never runs.
- **Reproduction:** `Promise.all([createVersion(d), createVersion(d)])` against a real database. When both read the same latest number, one rejects with raw `PrismaClientKnownRequestError P2002`.
- **Fix:** Detect the constraint from `meta.driverAdapterError.cause.constraint` (fields or index name), or fall back to "P2002 on model `DocumentVersion`" since that table has a single business unique key. Apply the same approach anywhere `meta.target` is assumed.
- **Regression tests:** Simulate a P2002 with the adapter meta shape and assert a retry. Make the concurrent integration test deterministic (see TEST-04).

### TEST-01 — Auth, User, and Workspace modules have no tests
- **Severity:** High · **Category:** Testing · **Status:** Confirmed
- **Files:** `src/modules/auth/*`, `src/modules/user/*`, `src/modules/workspace/*` contain no `*.test.ts`.
- **Impact:** Registration, OTP verification, login, refresh rotation and reuse detection, logout, password reset and change, and workspace CRUD/authorization have no regression protection. SEC-01, AUTH-01, and AUTH-02 all live here.
- **Fix:** Add service-level tests with mocked repositories, plus database-backed tests for rotation atomicity and OTP consumption (see Section 11).

---

## 4. Medium-Priority Issues

### AUTH-01 — Same-second refresh tokens are identical, so a duplicate session insert returns 500
- **Severity:** Medium · **Category:** Authentication · **Status:** Confirmed bug (verified empirically)
- **Files:** `src/lib/jwt.ts`: `signRefreshToken`; `src/modules/auth/auth.service.ts`: `login`, `refreshSession`; `prisma/schema.prisma`: `Session.tokenHash @unique`
- **Behavior:** The payload is just `{ userId }`, and `iat`/`exp` have one-second resolution. A scratch check with the installed `jsonwebtoken` confirmed that two signatures within one second are **byte-identical**. The second `session.create` then violates `tokenHash @unique`. That P2002 is not caught, so the client gets a 500.
- **Impact:** A double-submitted login, or two devices of the same user logging in or refreshing in the same second, fails with an internal error. In `rotateSession` the transaction rolls back, so no corruption, but the request fails.
- **Fix:** Add a random `jti` (`crypto.randomUUID()`) to refresh tokens. Optionally do the same for access tokens, which also helps future revocation.
- **Regression tests:** Two `login` calls in the same tick both succeed with distinct tokens.

### REL-01 — Committed auth operations are reported as failures when email sending fails
- **Severity:** Medium · **Category:** Reliability / Security · **Status:** Confirmed bug
- **Files:** `src/modules/auth/auth.service.ts`: `register` (~L54), `resendVerification` (~L97), `forgotPassword` (~L350); `src/service/email/email.service.ts` rethrows `Error("Failed to send…")`
- **Behavior:** The database commit happens first, then the email is sent, and a send failure propagates as a 500.
  - `register`: the user is created but the client sees an error. A retry returns `VERIFICATION_REQUIRED`, which sends no email.
  - `resendVerification`: the old OTPs are already invalidated, so the user is left with **no usable OTP**.
  - `forgotPassword`: it returns the generic message for unknown emails but a 500 for known ones while SMTP is down. That is an **account-existence oracle**.
- **Fix:** Treat email delivery as a post-commit side effect. Log the failure and return the normal response (or a specific "email delayed" status that does not differ by account existence). Keep generic responses identical across branches.
- **Regression tests:** A mocked transporter failure returns 2xx for register/resend/forgot, and an identical response for unknown and known emails.

### REL-02 — Malformed JSON and oversized bodies return 500 instead of 400/413
- **Severity:** Medium · **Category:** Error handling · **Status:** **Resolved.** `errorHandler` maps only these recognized body-parser types (type and status must both match) to fixed safe messages: `entity.parse.failed` → 400, `entity.too.large` → 413, `encoding.unsupported` and `charset.unsupported` → 415, `request.aborted` → 400. Only `{ parserErrorType, method, path }` is logged. Verified locally: `error.middleware.test.ts` and `body-parser.routes.test.ts` pass.
- **File:** `src/middleware/error.middleware.ts`: `errorHandler`
- **Behavior:** `express.json({ limit: "500kb" })` raises errors carrying `status`/`type` (`entity.parse.failed`, `entity.too.large`). `errorHandler` handles only `AppError`, `ZodError`, and database connectivity errors. Everything else becomes a 500, logged as `"UNHANDLED ERROR"`.
- **Impact:** Client mistakes look like server faults, monitoring gets polluted, and the 500 body includes the raw parser message in non-production.
- **Fix:** Map errors that have a numeric `status`/`statusCode` in the 4xx range (body-parser's `http-errors`) to that status with a safe message.
- **Regression tests:** Invalid JSON → 400, a body over 500 KB → 413.

### SEC-02 — Invitation creation is a global user-enumeration oracle
- **Severity:** Medium · **Category:** Security / Privacy · **Status:** Confirmed
- **File:** `src/modules/workspace-invitations/workspace-invitation.service.ts`: `createInvitation` (~L59–62)
- **Behavior:** It returns `404 "User with this email does not exist"` for unregistered emails. Anyone can register, create a workspace (becoming its OWNER), and probe arbitrary emails.
- **Impact:** It confirms which emails have CollabDocs accounts. Auth endpoints were carefully made enumeration-resistant (`forgotPassword`, `resendVerification`), so this undoes that.
- **Fix:** Decide the product rule. Either return a uniform response ("If this user exists they will be invited"), or support invitations for unregistered emails. With no rate limiting (SEC-01), this is also cheap to automate.
- **Regression tests:** The response for known and unknown emails is indistinguishable (if the uniform approach is chosen).

### SEC-03 — `NODE_ENV` defaults to `development`, which enables unsafe behavior in a misconfigured production deployment
- **Severity:** Medium · **Category:** Configuration / Security · **Status:** **Resolved.** Verified locally (reported by the user: `env.test.ts`, CORS, mail config, auth, error-middleware and socket suites pass; `tsc --noEmit` clean). `NODE_ENV` is now required (no default): a missing or invalid value fails `envSchema` with "NODE_ENV is required and must be one of: "development", "production", "test"", and the existing startup validation exits. Consumers of `env.NODE_ENV` are unchanged, so explicit values behave as before. Regression tests in `src/config/env.test.ts`. Deployments must set `NODE_ENV=production` explicitly (no deployment config exists in the repository).
- **Files:** `src/config/env.ts` (`.default("development")`), `src/lib/logger.ts`, `src/lib/prisma.ts`, `src/lib/socket.ts`, `src/middleware/error.middleware.ts`, `src/modules/auth/auth.controller.ts`
- **Behavior:** If `NODE_ENV` is unset in production, the following all switch on together:
  - Refresh cookie `secure: false`.
  - 500 responses expose `err.message`.
  - Prisma logs every query.
  - Socket.IO CORS allows localhost origins.
  - The logger requires `pino-pretty`. That package is a **devDependency**, so a `npm ci --omit=dev` deployment crashes at startup.
- **Fix:** Require `NODE_ENV` explicitly (no default), or default to `production`. Gate the dev-only conveniences on an explicit `development` value.
- **Regression tests:** Env-schema tests for missing or invalid `NODE_ENV`.

### SEC-04 — Access tokens and open sockets survive logout, password change, and password reset
- **Severity:** Medium · **Category:** Authentication · **Status:** Architectural concern
- **Files:** `src/middleware/authenticate.ts`, `src/middleware/socket-auth.middleware.ts`, `auth.repository.ts` (`updatePasswordAndRevokeSessions`, `completePasswordReset`)
- **Behavior:** `authenticate` checks only the JWT signature/expiry and that the user exists. Session revocation affects refresh tokens only. Existing sockets are never disconnected on password change or reset.
- **Impact:** After a compromise-driven password reset, the attacker keeps REST access and a live socket until the access token expires (15 minutes by default, but `JWT_ACCESS_EXPIRES_IN` is configurable without bound).
- **Fix (proportionate):** Keep stateless access tokens, but on password change/reset also `getIO().in(getUserRoom(userId)).disconnectSockets(true)`, and cap `JWT_ACCESS_EXPIRES_IN` in the env schema. Optionally add a per-user `tokenVersion` checked in `authenticate`. That costs no extra query, because `authenticate` already loads the user.
- **Regression tests:** Sockets for the user are disconnected after a password change.

### PERF-01 — `authenticate` runs up to 7 times per request
- **Severity:** Medium · **Category:** Performance · **Status:** **Resolved.** Verified locally: `tsc --noEmit` clean; `authenticate.test.ts` 18/18 and `authenticate.routes.test.ts` 33/33; 11 existing route suites 261/261.
  - **A:** `authenticate.ts` keeps a module-level `WeakSet<Request>`. The first pass for a request runs the full, unchanged check (JWT, user lookup, `tokenVersion`, `req.user`). Only on success is the request added, just before `next()`. Later passes for the same request object call `next()` at once. Failures never mark a request, every new request is verified from scratch, nothing is cached across requests, and every router-level registration is kept.
  - **B:** `workspace-invitation.routes.ts` no longer uses `router.use(authenticate)`. `authenticate` is the first middleware on each of its five routes (`GET /invitations/received`, `PATCH /invitations/:id/respond`, `PATCH /invitations/:id/cancel`, `POST` and `GET /workspaces/:ws/invitations`), so unknown `/api/*` paths, including `/api/auth/<typo>`, reach the 404 handler.
  - **Tests:** `authenticate.test.ts` (new per-request guard block), plus new `authenticate.routes.test.ts`. It covers one user lookup for chat, invitations, versions, access and folders; 401 without a token across all routers; all five invitation routes tested on an isolated router; and 404 for unknown paths with and without a token.
- **File:** `src/app.ts` (~L35–46) together with every router that calls `router.use(authenticate)`
- **Behavior:** Six routers are mounted at `/api/workspaces` and one at `/api`, each with router-level `authenticate`. Express runs router-level middleware for every request under the mount path, even when that router has no matching route. A scratch reproduction mirroring the mount order measured:
  - `GET /api/workspaces/:id` → auth ran 1×
  - `…/:id/chat/messages` → **6×**
  - `…/:id/invitations` → **7×**
  - `/api/documents/:id/versions` → 2× (content router + versions router)

  Each run does a JWT verification plus a `user.findUnique`.
- **Impact:** Up to 6 redundant database round-trips per request on the busiest endpoints (chat), against a 10-connection pool.
- **Side effect:** The invitation router is mounted at `/api` with router-level auth, so any unknown `/api/*` path, including `/api/auth/<typo>`, returns **401 instead of 404**.
- **Fix:** Authenticate once, e.g. `app.use("/api", authenticateExcept(publicAuthRoutes))`, or apply `authenticate` per route rather than per router. Mount the invitation routes under specific prefixes.
- **Regression tests:** A spy shows `authenticate` called exactly once for chat and invitation routes. An unknown `/api/foo` returns 404.

### DATA-02 — Concurrent folder moves can create a cycle
- **Severity:** Medium · **Category:** Data integrity / Concurrency · **Status:** **Resolved.** `moveFolder` serializes every folder move in the workspace by locking the workspace row first. Verified locally (reported by the user).
- **File:** `src/modules/folders/folder.repository.ts`: `moveFolder` (lock ~L222–228, cycle CTE ~L239–255)
- **Behavior:** The transaction locks only the source and target rows (`FOR UPDATE`) and checks the target's ancestor chain. Two moves with **disjoint** lock sets can each pass their check.
- **Example:** Root has `P` and `R`. `Q` is a child of `R`, and `S` is a child of `P`.
  - T1 moves `P` into `Q`: it locks {P,Q} and checks ancestors(Q) = {Q,R}, so it passes.
  - T2 moves `R` into `S`: it locks {R,S} and checks ancestors(S) = {S,P}, so it passes.
  - Both commit under READ COMMITTED, giving `P→Q→R→S→P`.
- **Impact:** The cycle becomes unreachable from root. Every later `moveFolder` cycle check that walks into it uses `UNION ALL` with no cycle guard, so it **recurses until the 10-second transaction timeout**.
- **Fix:** Serialize tree mutations per workspace (`pg_advisory_xact_lock(hashtext(workspaceId))` inside the transaction, or lock the workspace row). Add `CYCLE`/`UNION` protection to the CTE defensively.
- **Regression tests:** Two concurrent cross-moves: exactly one succeeds. The CTE terminates on cyclic data.

### DATA-03 — Comments are orphaned when documents are deleted through folder or workspace cascades
- **Severity:** Medium · **Category:** Data integrity · **Status:** **Resolved.** Folder and workspace deletion delete the affected documents' comments in the same transaction (option a); the related race is closed by DATA-08. Verified locally (reported by the user).
- **Files:** `prisma/schema.prisma` `Comment` (polymorphic `targetType`/`targetId`, no FK); `src/modules/documents/document.service.ts` `deleteDocument` (~L215) is the **only** caller of `commentRepository.deleteByTarget`; `folder.service.ts` `deleteFolder`; `workspace.service.ts` `deleteWorkspace`
- **Behavior:** Folder and workspace deletion rely on the database cascade (`Document.folder`/`workspace onDelete: Cascade`), which cannot reach comments.
- **Impact:** Unbounded orphan rows. They are not exposed (reads require the document to exist), but they stay attributed to their authors indefinitely. A future feature that lists "my comments" would surface dangling references.
- **Fix:** Either (a) collect the affected document IDs inside the folder/workspace deletion transaction and delete their comments, or (b) add a nullable `documentId` FK with `onDelete: Cascade` while `DOCUMENT` is the only target type. Option (b) is simpler and enforced by the database.
- **Regression tests:** Deleting a folder or a workspace leaves zero comments for the deleted documents.

### DATA-04 — Folder deletion cascades every nested document, ignores per-document permissions, and has no recovery
- **Severity:** Medium · **Category:** Data integrity / Authorization · **Status:** Architectural concern
- **Files:** `src/modules/folders/folder.service.ts`: `deleteFolder`; `prisma/schema.prisma` `Document.folder onDelete: Cascade`
- **Behavior:** Any workspace EDITOR can delete a folder, which permanently deletes every document in its subtree along with their content, versions, and access rows. That includes documents the editor is restricted to VIEWER on (compare AUTHZ-01).
- **Fix:** Decide the product rule. Options: block deletion of non-empty folders, reparent documents to root (`onDelete: SetNull` on `Document.folder`), or require `canEdit` on all contained documents. Soft delete is a larger feature and not required to fix the authorization gap.
- **Regression tests:** The chosen rule is enforced for restricted documents.

### RT-01 — A `chat:join` racing a membership revocation can re-admit a removed user
- **Severity:** Medium · **Category:** Real-time authorization · **Status:** **Resolved.**
  - Verified locally: `tsc --noEmit` clean; `workspace-chat.socket.test.ts` 33/33 and `membership.repository.test.ts` 14/14.
  - Socket and membership suites 85/85.
  - Neon `workspace-chat.join-race.integration.test.ts` 2/2: removal-first join gets NOT_FOUND and never enters the room; join-first is evicted and receives no later broadcast.
  - Neon `auth.session-revocation.integration.test.ts` 7/7.
  - `chat:join` now runs one short transaction (`{ maxWait: 10000, timeout: 10000 }`): `membershipRepository.lockMembershipForKeyShare` (`SELECT id, role … FOR KEY SHARE`), then `socket.join(room)` while the lock is held. A missing row gives the same `NOT_FOUND`, and a disconnect gives the same `INTERNAL_ERROR`.
  - Removal and leaving lock the row `FOR UPDATE` and evict after commit, so the two serialize: either the join completes first and the eviction removes the socket, or the join waits and then finds no row. Role changes (NO KEY UPDATE) do not conflict with the join's lock.
  - If the transaction fails after the join, the socket leaves the room again.
  - The database client is injectable (`registerWorkspaceChatSocketHandlers(socket, membershipRepo, db)`).
  - Tests: `workspace-chat.socket.test.ts` (lock order and transaction unit tests), `membership.repository.test.ts`, and `workspace-chat.join-race.integration.test.ts` (Neon, both orders, deterministic via `pg_blocking_pids`).
- **Files:** `src/modules/workspace-chat/workspace-chat.socket.ts` (`chat:join` ~L103–155); `src/modules/memberships/membership.socket-emitter.ts` (`socketsLeave` ~L50)
- **Behavior:** `chat:join` checks membership, then (after awaits) calls `socket.join(room)`. If `removeMember` commits and evicts (`socketsLeave`) between those two steps, the join lands after the eviction.
- **Impact:** A removed user keeps receiving workspace chat broadcasts until they disconnect or their token expires.
- **Fix:** After `socket.join`, re-check membership and leave if it is gone. Or record a per-socket "revoked workspaces" set that the emitter updates and `chat:join` consults.
- **Regression tests:** With the membership lookup and the eviction interleaved, the socket is not in the room afterwards.

### API-01 — No CORS on the REST API, while Socket.IO allows the Vite origin
- **Severity:** Medium · **Category:** API / Configuration · **Status:** **Resolved** (verified locally: `tsc --noEmit` clean; `cors.test.ts` 44/44 and `cors.routes.test.ts` 22/22 pass; existing app-level route and cookie tests 104/104 pass)
- **Files:** `src/app.ts`, `src/config/cors.ts` (new), `src/config/env.ts`, `.env.example`, `package.json`. Unchanged: `src/lib/socket.ts`, cookie options.
- **Root cause (confirmed):** The REST app had no CORS middleware, so it never sent `Access-Control-*` headers. Cross-origin requests that need a preflight (JSON bodies, `Authorization`) failed in the browser. The preflight was answered in three ways, none with CORS headers:
  - `/api/auth/*`: `200 Allow: POST`, from the Express router's automatic `OPTIONS` response.
  - Routers using `router.use(authenticate)`: **401**, because a preflight never carries `Authorization`.
  - Unknown paths: 404.

  Socket.IO has its own separate policy and was unaffected.
- **Implemented:**
  1. **`cors` and `@types/cors`** are now direct dependencies, using the versions already in the lockfile through socket.io.
  2. **Optional `CORS_ALLOWED_ORIGINS`** (comma-separated, trimmed, deduplicated). Each entry must be an exact http(s) origin: `new URL(v).origin === v`, with no `*`. The validation rejects:
     - wildcards (including `https://*.example.com`) and `null`;
     - paths, trailing slashes, queries and fragments;
     - credentials in the URL, explicit default ports and uppercase hosts;
     - non-http schemes and invalid URLs;
     - empty values and empty entries.

     Any invalid entry fails startup validation.
  3. **`buildCorsOptions(env)`**, a pure function in `src/config/cors.ts`, sets the allowed origins:
     - the explicit list, if set, in every environment;
     - unset outside production: `http://localhost:5173` and `http://127.0.0.1:5173`, matching `socket.ts`;
     - unset in production: `origin: false`, meaning same-origin only.

     Its other settings: `credentials: true`; methods GET/HEAD/POST/PUT/PATCH/DELETE; allowed headers `Content-Type, Authorization` (static, not reflected); exposed headers `Retry-After`; `maxAge: 600`; the standard 204 preflight. Origins are matched by an exact-allowlist callback, not a plain array. With an array, cors 2.8.6 still sends `Access-Control-Allow-Credentials` and the preflight lists to origins it doesn't allow, and to requests with no `Origin` at all. With the callback, an unlisted, `null` or missing `Origin` gets no CORS headers and the request continues unchanged.
  4. **`app.use(cors(buildCorsOptions(env)))`** is the first middleware, so preflights are answered before authentication. Parser, 401, 404 and 503 responses to an allowed origin all carry the CORS headers.
- **Unchanged:** cookie options (`SameSite=Lax`, `Path=/api/auth`, `secure` in production), authentication, refresh logic and Socket.IO.
- **Deployment requirement:** if the frontend and API are cross-origin in production, `CORS_ALLOWED_ORIGINS` must be set. Socket.IO stays same-origin-only in production and needs a separate follow-up for a cross-origin deployment. `SameSite=Lax` works for same-site deployments (e.g. `app.example.com` → `api.example.com`). A cross-site deployment would need a deliberate cookie change.
- **Tests:**
  - `src/config/cors.test.ts`: env validation (accepted and rejected values, trimming, deduplication, fail-whole-value) and the policy for each environment.
  - `src/middleware/cors.routes.test.ts`: real app over raw HTTP. Covers allowed and untrusted origins, `null`, preflight 204 before `authenticate`, methods/headers/max-age, a disallowed header, no-`Origin` behaviour, login `Set-Cookie`, 401 refresh, 401 on a protected route, 503 `Retry-After`, REL-02 400, and 404.
- **Remaining (outside API-01):** Socket.IO cross-origin production policy, only if such a deployment is chosen. Frontend follow-up: an API base URL, `credentials: "include"` for refresh and logout, and serving the dev frontend from `localhost` rather than `127.0.0.1` so the Lax cookie is same-site.

### DB-01 — Hand-written partial/expression unique indexes vs. Prisma drift — **Resolved: not an issue**
- **Severity:** None · **Category:** Database · **Status:** Investigated and cleared
- **Concern:** `workspace_invitations_workspace_invitee_pending_idx` (partial, `WHERE status='PENDING'`) and the two `folders_*_lower_name_idx` expression/partial indexes exist only in migration SQL, not in `schema.prisma`. The concern was that a future `migrate dev` would generate `DROP INDEX` for them.
- **Evidence (read-only, live Neon database):**
  - `pg_indexes` shows all three indexes present with the expected definitions.
  - `prisma migrate status` reports 16/16 migrations applied.
  - `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` outputs *"This is an empty migration."*, so Prisma 7 ignores these indexes and does not treat them as drift.
- **Residual advice:** When reviewing future generated migrations, still check that they never touch these index names. Integration tests that rely on them (folder P2002, duplicate pending invitations) remain the safety net.

---

## 5. Low-Priority Issues and Technical Debt

| ID | Status | File / Function | Finding | Recommended fix |
|---|---|---|---|---|
| SEC-05 | Confirmed (verified empirically). **Resolved**: verified locally (user's full-suite run: `auth.validator.test.ts` 29/29, plus the password, auth service/routes and OTP integration suites passing) | `lib/password.ts`, `auth.validator.ts` (max 100 chars) | bcrypt silently ignores bytes beyond 72. A scratch check confirmed that two passwords sharing the first 72 bytes match. A 100-*character* limit can be up to 400 bytes. | Cap passwords at 72 **bytes** (`Buffer.byteLength`), or pre-hash. Implemented: passwords being set (register `password`, reset and change `newPassword`) require 8+ characters and at most 72 UTF-8 bytes (replaces the 100-character max); `hashPassword` refuses (`bcrypt.truncates`) to hash anything longer (500, generic message). Login `password`, change `currentPassword` and `comparePassword` are unchanged, so accounts with older passwords over 72 bytes can still sign in and change their password. No hash-format change or migration. |
| SEC-06 | Confirmed. **Resolved**: verified locally (reported by the user: password helper, auth service, auth controller/routes, CORS/body-parser and session-revocation suites pass; `tsc --noEmit` clean) | `auth.service.ts` `login` | An unknown email returns without a bcrypt compare, so response time reveals account existence. | Compare against a fixed dummy hash when the user is missing. Implemented: `login` now awaits `comparePasswordForMissingUser` (`lib/password.ts`) before the same generic 401. The dummy hash is created once (memoized) from a random secret with the real `SALT_ROUNDS`, so it is a valid 60-character `$2b$10$` hash and the comparison does the same work; it always resolves `false`. Response bodies, the wrong-password path, the unverified-account 403 and successful login are unchanged. No artificial delays. Rate limiting remains SEC-01. |
| SEC-07 | **Resolved** (HSTS and `trust proxy` deferred to deployment) | `app.ts` | No security headers, `x-powered-by` is on, `trust proxy` is unset (so behind a proxy `req.ip`, stored in `Session.ipAddress`, is the proxy's address). | Set `app.disable("x-powered-by")`, add minimal headers, set `trust proxy` when deployed behind one. Implemented: `app.disable("x-powered-by")`; new `middleware/security-headers.middleware.ts`, registered first, sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Referrer-Policy: no-referrer` on every response. No new dependency. Deliberately deferred (deployment not defined in the repository): HSTS (belongs at the TLS terminator) and `trust proxy` (needs the real proxy hop count). |
| SEC-08 | Confirmed | `document-content/versions/comment` services | A nonexistent document returns "Document not found", while an existing document in another tenant returns "Workspace not found": an existence oracle. Low risk because IDs are UUIDs. | Return the same 404 message for both. |
| SEC-09 | Confirmed. **Resolved** (verified locally, reported by the user: `tsc --noEmit` clean, `npm test` passes, Neon `auth.session-revocation.integration.test.ts` 7/7). Strict `typ` enforcement: `assertTokenPurpose` rejects a missing `typ` as well as a wrong one; the transition was dropped because no production deployment exists, so no pre-SEC-09 tokens are in circulation | `lib/jwt.ts` | Access and refresh tokens have the same shape with no `typ` claim. If the two secrets were configured identically, a 7-day refresh token would work as an access token. | Add a `typ` claim and check it, or enforce distinct secrets in the env schema. Implemented: (1) `envSchema` rejects equal `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` / `JWT_RESET_SECRET` ("JWT secrets must be distinct"); (2) access tokens are signed with `typ: "access"`, refresh tokens with `typ: "refresh"`, and each verifier rejects a token whose `typ` names another purpose; a missing `typ` is still accepted for legacy in-flight access tokens and existing refresh sessions; (3) verification accepts only HS256. Refresh hashing, session lookup, reuse detection, rotation, revocation, cookies, lifetimes and `tokenVersion` are unchanged. **Remaining:** once `JWT_REFRESH_EXPIRES_IN` (default 7d) has elapsed after deployment, make a missing `typ` invalid (TODO in `assertTokenPurpose`, `lib/jwt.ts`); SEC-09 is not closed until then. |
| SEC-10 | Confirmed. **Resolved** (verified locally, reported by the user: `tsc --noEmit` clean, `npm test` passes, Neon `auth.otp.integration.test.ts` 14/15 in each of three runs; the one failure each time was two "Can't reach database server" connection errors during a concurrent burst (12 requests, and also with 10 in one retry), in a test that does not touch the fallback, while the attempt limit itself held). Legacy SHA-256 fallback removed: `otpMatches` is HMAC-only and `legacySha256` is gone; removed before the first production deployment, so no pre-SEC-10 codes exist outside development data | `lib/otp.ts` | OTPs are stored as unsalted SHA-256 of a 6-digit space, which is instantly reversible from a database leak during the 10-minute window. | Use an HMAC keyed by a server secret. Implemented: new required `OTP_HMAC_SECRET` (min 32 chars, must differ from all JWT secrets); `hashOTP(otp, purpose)` stores HMAC-SHA-256 over `"<purpose>:<otp>"` (`email-verification` / `password-reset`); `otpMatches` compares in constant time (`timingSafeEqual`, malformed stored values return false). Verification passes the stored hash to the atomic consume, so a concurrent rotation still fails. No schema change (still 64 hex chars). **Temporary:** `otpMatches` also accepts a legacy SHA-256 record for codes issued before deployment; remove after 10 minutes plus a margin (TODO in `lib/otp.ts`). Attempt limits, reissue rules, expiry, consumption, cleanup and email delivery unchanged. |
| API-02 | **Resolved** (verified locally: `tsc --noEmit` clean; new validator and route tests 88/88; existing folder/document unit and route suites 225/225) | `folder.validator.ts`, `folder.routes.ts`, `folder.controller.ts` `list`; `document.validator.ts`, `document.routes.ts`, `document.controller.ts` `list` | Root cause: neither list route validated its query, and raw `req.query` values reached Prisma. Folders had no way to request root-only listing: the service/repository already supported `parentFolderId = null`, but nothing at the HTTP layer produced it. `?parentFolderId=null`, `root`, `""` or a non-UUID silently returned `200 []`. Repeated keys arrive as an array (Express 5 `simple` query parser) and caused a `PrismaClientValidationError` 500 on both routes. A non-UUID `folderId` on documents also returned `[]`. **Implemented:** `listFoldersQuerySchema` (`parentFolderId`) and `listDocumentsQuerySchema` (`folderId`) accept only an omitted value, the exact string `root`, or a UUID. Unrelated query parameters are ignored. Each schema is applied with `validateQuery` before the controller. The controllers read `res.locals.query` (with the existing schema-parse fallback) and map `root` → `null`; an omitted value stays `undefined`, meaning all items. Both endpoints share one contract: omitted → all; `root` → root level; UUID → that parent/folder; `null`, `""`, other casings, malformed UUIDs and repeated keys → the standard 400 "Validation failed" with field-level details. A valid but nonexistent or cross-workspace UUID still returns 200 `[]`. Unchanged: services, repositories, authorization, sorting, pagination and DTOs. Tests: `folder.validator.test.ts` (new), `document.validator.test.ts`, and an API-02 block in `folder.routes.test.ts` and `document.routes.test.ts`. | No further fix needed. |
| API-03 | **Resolved** (verified locally: `tsc --noEmit` clean; comment pagination, validator, repository, service and route tests 108/108; version tests 56/56; invitation tests 114/114; SEC-08 route and CORS tests 36/36; Neon `comment.integration.test.ts` 34/34 and `document.existence.sec08.integration.test.ts` 14/14) | Various | Pagination is inconsistent: page/total (shared-with-me), cursor (notifications, chat), offset with no total (versions, invitations). Lists are unbounded: documents, folders, comments, members, versions when `limit` is omitted. Investigation: documents, folders, members, document access and the user's workspace list are workspace- or user-scoped, metadata-only and need the complete set, so they stay unpaginated. **API-03A (versions):** `listVersionsQuerySchema` had optional `limit`/`offset` with no default, so `GET /api/documents/:id/versions` without `limit` ran `take: undefined` and returned the whole history. Implemented: the schema defaults `limit` to 20 (max 100 kept) and `offset` to 0; the validated values reach the service unchanged through the existing controller. `DocumentVersionRepository.listVersions` defaults an omitted `limit` to `DEFAULT_LIST_VERSIONS_LIMIT` (20) and `offset` to 0, so internal callers cannot load an unbounded history. Unchanged: bare-array response, `versionNumber desc` order, the summary projection (no `content`), authorization, and validation of explicit values. Tests: `document-version.validator.test.ts` (new), `document-version.routes.test.ts` (new), and a listVersions block in `document-version.repository.test.ts`. | API-03A: no further fix needed. **API-03B (invitations): resolved** (verified locally: `tsc --noEmit` clean; repository tests 19/19; invitation service, route, controller and validator tests 144/144). Both `listReceivedInvitations` and `listWorkspaceInvitations` ordered by `createdAt desc` only, so invitations sharing a timestamp could move between offset pages (duplicated or skipped). Both now order by `[{ createdAt: "desc" }, { id: "desc" }]`. Filtering, limit/offset defaults and maximums, authorization, DTOs and the response are unchanged. Tests: the three existing `workspace-invitation.repository.test.ts` list assertions now expect the new ordering, plus a status-filtered workspace-list case and an ordering check covering both methods. **API-03C (comments): resolved.** `GET /api/comments` loaded every comment on the target (no `take`). It now uses cursor pagination following the notification/chat convention. Query: `limit` 1–50, default 20, plus an optional opaque `cursor`; `getCommentsQuerySchema` stays `.strict()`. The cursor is base64url JSON `{ createdAt, id }`, at most 112 characters, decoded strictly (canonical base64url, exactly two keys, a real canonical ISO-8601 UTC timestamp, a UUID id). It is validated in the schema, so a malformed or repeated cursor returns 400 "Invalid pagination cursor" before the service runs; the service decodes it again for direct callers. `CommentRepository.findPageByTarget` replaces the unbounded `findByTarget`: it always filters by `targetType` and `targetId`, adds `createdAt < c.createdAt OR (createdAt = c.createdAt AND id < c.id)` for later pages, orders by `createdAt desc, id desc`, fetches `limit + 1`, takes `nextCursor` from the last returned row, and clamps the limit to 1–50 (default 20) for direct callers. The response is `{ items, nextCursor, hasMore }`, a breaking change from the bare array (no frontend consumer exists yet). Unchanged: comment DTO fields, the SEC-08 membership-scoped 404, the canRead 403, the unsupported-target 400, and create, update and delete. Tests: new `comment.pagination.test.ts`, `comment.validator.test.ts`, `comment.repository.test.ts` and `comment.routes.test.ts`; updated `comment.service.test.ts`; the existing Neon suites `comment.integration.test.ts` and `document.existence.sec08.integration.test.ts` now destructure `items` with their assertions unchanged; the `document.existence.sec08.routes.test.ts` repository mock was renamed. No further fix needed. |
| API-04 | **Resolved** (verified locally: `tsc --noEmit` clean; comment validator and route tests 68/68; comment service, repository, pagination, body-parser and SEC-08 route tests 98/98) | `comment.validator.ts` `createCommentSchema`, `updateCommentSchema` | Comment content had no maximum length on create or edit (chat caps at 5000); only the 500 KB body limit applied, so one comment could be about 0.5 MB and a 50-item comment page about 25 MB. Empty and whitespace-only content were already rejected (`.trim()` runs before `.min(1)`), and the create and update rules were already identical. **Implemented:** exported `MAX_COMMENT_CONTENT_LENGTH = 5000` (matching chat; zod 4 measures string length in Unicode code points, so an emoji counts as 1 and the worst case is about 20 KB of UTF-8 per comment) and one shared content schema used by both create and update: `z.string("Content is required").trim().min(1, "Content cannot be empty").max(5000, "Content cannot exceed 5000 characters")`. Trimming happens before both length checks, so surrounding whitespace does not count and the stored value is trimmed. Over-limit content returns the standard 400 "Validation failed" with `{ field: "content", message: "Content cannot exceed 5000 characters" }`; it is never truncated. Bodies over 500 KB still return REL-02's 413 before validation. Deliberately unchanged: no database CHECK constraint or migration (every write goes through the validated API, and chat's identical limit is also zod-only); service, repository, DTO, authorization and pagination; zero-width characters (out of scope). Tests: `comment.validator.test.ts` (both schemas: 5000 accepted, 5001 rejected, padded 5000 accepted trimmed, code-point counting (2500, 2501 and 5000 emoji accepted, 5001 emoji rejected), missing, empty, whitespace-only and non-string content) and `comment.routes.test.ts` (POST and PATCH: 5000 reaches the service, 5001 and whitespace-only return 400 without calling the service; a ~600 KB POST returns 413). | No further fix needed. |
| API-05 | Confirmed. **Resolved** (verified locally, reported by the user: `tsc --noEmit` clean; workspace-chat suites including the new `workspace-chat.dto.test.ts` and `npm test` pass) | `workspace-chat.dto.ts` `toChatMessageDTO` | Deleted messages still expose `document {id,name}` and `replyTo`. | Null these out for deleted messages. Implemented: `toChatMessageDTO` returns `document: null` and `replyTo: null` when the message is deleted; this covers the list, the DELETE response and the `chat:message:deleted` event, including rows deleted earlier (soft delete keeps `documentId`/`replyToMessageId`). Live messages unchanged; response shape unchanged; no database change. Tests in new `workspace-chat.dto.test.ts`. |
| API-06 | Confirmed | `document-access.service.ts` `getDocumentAccess` | Document editors may share but cannot see the access list, so they cannot tell whether an override exists (and get a 403 on existing overrides). | Allow `canShare` users to read the list, or a reduced version of it. |
| API-07 | **Resolved** (verified locally, reported by the user: `tsc --noEmit` clean; `document-access.test.ts` and `document-access.authz02.routes.test.ts` pass) | `document-access.controller.ts` `setAccess`; `document-access.service.ts` `setDocumentAccess` / `setDocumentAccessWithOutcome` | `PATCH /api/workspaces/:workspaceId/documents/:documentId/access/:userId` is an upsert with three outcomes: create (insert + `DOCUMENT_ACCESS_OVERRIDE_CREATED`), update (role change + `DOCUMENT_ACCESS_OVERRIDE_CHANGED`) and no-op (same role: no write, no notification). It returned 200 for all three, unlike the other create endpoints, which return 201. The service returned only the DTO, so the controller could not tell them apart. **Implemented:** the existing implementation is now `setDocumentAccessWithOutcome(...)`, returning `{ access, created }`, with `created: true` only for the `createAccess` branch. `setDocumentAccess(...)` keeps its exact signature and return type as a wrapper returning `.access`, so existing callers and tests are unchanged. The controller returns 201 when `created` and 200 for update or no-op, with the same response body. The transaction, AUTHZ-02 membership lock, authorization, notifications, P2002 → 409 handling and DTOs are unchanged. `GET` (200) and `DELETE` (200 with a message) were already correct. Tests: `document-access.authz02.routes.test.ts` (the three create-path assertions now expect 201; new update → 200 and no-op → 200 cases) and `document-access.test.ts` (new API-07 block: create/update/no-op outcomes, the wrapper still returns the plain DTO, P2002 is still 409). | No further fix needed. |
| API-08 | **Resolved** (verified locally: `tsc --noEmit` clean; `document-content.repository.test.ts` 8/8 and `document-version.repository.test.ts` 23/23; Neon `document-content.integration.test.ts` API-08 block 3/3) | `document.repository.ts` `lockForContentWrite` (new); `document-content.repository.ts` `updateWithRevision`; `document-version.repository.ts` `restoreVersion` | Content edits and version restores never wrote the `documents` row. Prisma's `@updatedAt` is client-side and only covers writes to that row, and there is no trigger. So `Document.updatedAt` reflected only renames and moves, as did shared-with-me `sortBy=updatedAt`. **Implemented:** `lockForContentWrite` (`SELECT id FROM "documents" WHERE id = $1 FOR NO KEY UPDATE`, returns whether the document exists). `updateWithRevision` is now one transaction (`{ maxWait: 10000, timeout: 10000 }`): document lock; missing document → NOT_FOUND without touching content; the unchanged revision-guarded `updateManyAndReturn`; on success `document.update({ updatedAt: now })`; on zero rows the unchanged re-read gives NOT_FOUND or CONFLICT. `restoreVersion` takes the same lock first in its existing transaction (15s timeout and collision retry unchanged) and, after a successful content update, sets `Document.updatedAt` before the snapshot insert. Content and document get the same `now` in both paths; failed edits and restores write nothing. Lock order is document → content, matching document deletion's delete-then-cascade order. Content-first would deadlock with a concurrent delete; this also closes the restore part of DATA-08 residual (d). Unchanged: services, controllers, result types, OCC semantics, authorization, error mapping, first-read `getOrCreate`, version snapshots (`createVersion`), schema (no migration or trigger). Tests: `document-content.repository.test.ts` (new); `document-version.repository.test.ts` (`makeTx` gains the lock and document update, plus a new API-08 block); a sequential API-08 block in `document-content.integration.test.ts` (Neon). | No further fix needed. |
| API-09 | **Resolved** (verified locally: `tsc --noEmit` clean; content, document repository, document and SEC-08 route unit tests 185/185; migration `20261111120000_backfill_document_contents` deployed to the Neon dev database with 0 documents left without content; Neon `document-content.integration.test.ts` 23/23, including the 5 API-09 tests, and `document.existence.sec08.integration.test.ts` 14/14) | `document.repository.ts` `create`; `document-content.service.ts` `getContent`; migration `20261111120000_backfill_document_contents` | Root cause: document creation never created content, and `getContent` called `getOrCreate` (an upsert), so the first GET, even by a VIEWER, inserted `{}` at revision 1. Until then `PUT /content`, `POST /versions` and restore all returned 404 "Document content not found" for a valid document. **Implemented:** (1) `documentRepository.create` creates the content row in the same create (nested `content: { create: { content: {}, revision: 1 } }`), on the caller's client, so inside `createDocument`'s existing transaction after its DATA-08 workspace lock; no new transaction, return value unchanged. (2) `getContent` is read-only: unchanged membership lookup (SEC-08), `resolveDocumentAccess` and `canRead`, then `findByDocumentId`; a missing row returns 404 "Document content not found" (the same response as PUT and versions), and GET never writes. (3) Data-only migration: an idempotent anti-join `INSERT … SELECT` gives every document without content an empty row (`gen_random_uuid()::text`, `'{}'::jsonb`, revision 1, `CURRENT_TIMESTAMP`), plus `ON CONFLICT ("documentId") DO NOTHING`; it never modifies existing content or documents. No schema change. `getOrCreate` is kept (no production caller now; used by integration-test setup). Unchanged: DTOs, service signatures, OCC, authorization, deletion and restore. Tests: `document-content.test.ts` (GET reads via `findByDocumentId`, a missing row gives 404 without creating it, authorization-failure cases assert content is never read); `document.repository.test.ts` (nested content create on the supplied client and on the default client); a sequential API-09 block in `document-content.integration.test.ts` (Neon). | No further fix needed. |
| API-10 | Confirmed | `documents/document.repository.ts` `findSharedWithMe` | Dormant overrides held by current OWNER/ADMIN still appear in shared-with-me with the override's `permission`, not the effective ADMINISTRATOR. `owner` is actually the document *creator*. | Filter or annotate; rename the field to `createdBy`. |
| NOTIF-01 | Confirmed. **Resolved**: verified locally (reported by the user: `notification.dto.test.ts`, service and `GET /api/notifications` route tests pass; `tsc --noEmit` clean) | `notification.dto.ts` `toNotificationListDTO` | A single malformed `data` row throws `AppError(500)` for the whole inbox page. | Skip and log bad rows instead of failing the page. Implemented: `toNotificationDTO` throws a dedicated `MalformedNotificationRecordError` (still 500, same message) for a payload failing its schema or an unknown eventType; `toNotificationListDTO` maps each record independently, skips and logs (ID, eventType) only that error, keeps the order of valid records, and rethrows anything else. `nextCursor`/`hasMore` still come from the raw repository page. Unchanged by design: `PATCH /:id/read` on a malformed record still returns 500 (after its update commits); unread count still counts malformed rows; malformed rows are not repaired or deleted. |
| NOTIF-02 | Confirmed. **Resolved**: verified locally (reported by the user: notification, calling-service, HTTP 500/400 classification and error-middleware suites pass; `tsc --noEmit` clean) | `notification.service.ts`, `workspace-invitation.service.ts` | Internal `schema.parse` failures (invariant violations) surface as **400 "Validation failed"** with field details. | Use `safeParse` for internal invariants and throw an internal error. Implemented in `notification.service.ts` only (the `workspace-invitation.service.ts` parses validate client input and correctly stay 400): `createNotification` input and the authenticated `recipientId` in `listNotifications`/`getUnreadCount`/`markAsRead`/`markAllAsRead` now use `safeParse`; a failure logs `check`, event type and Zod issue paths/codes (no values) and throws `InternalNotificationValidationError` (500, "Failed to process notification", no details), which still rolls back the caller's transaction. Unchanged: the route-param `notificationId` check (client input, still a ZodError → 400), `error.middleware.ts`, `validate.middleware.ts`, request schemas, NOTIF-01. |
| DATA-05 | **Resolved** | `document-access.service.ts` `setDocumentAccess` vs `membership.service.ts` `removeMember` / `leaveWorkspace` | Originally: under READ COMMITTED, an override inserted concurrently with a removal could survive for a now-non-member. Resolved by the AUTHZ-02 membership-row locking protocol: `setDocumentAccess` (create and update) and `removeMember` / `leaveWorkspace` all lock the target's membership row `FOR UPDATE` before touching `document_access`, so the operations serialize (lock order: membership row → override rows). Whichever wins, no stale override survives. Verified by deterministic `pg_blocking_pids` integration tests in `document-access.authz02.integration.test.ts`: removal-first share → 404 (AUTHZ-02), share-first → `removeMember` waits and deletes the committed override, and removal-first override update → 404 with nothing left. | No further fix needed. Transaction-reliability follow-up (not the correctness fix): `removeMember` now uses `{ maxWait: 10000, timeout: 10000 }`, because its wait on a concurrently held membership lock counts against the transaction timeout. |
| DATA-06 | **Resolved** (verified locally, reported by the user: unit and lifecycle integration tests pass) | `workspace-invitation.service.ts` `respondToInvitation` (accept branch) | Root cause: when an invitation passed the initial expiry check but expired before the in-transaction acceptance claim, the fallback ran `updateStatusIfPending(EXPIRED, tx)` and then threw `BadRequestError` inside the interactive transaction, so Prisma rolled the EXPIRED update back and the row stayed PENDING (the DTO and list filters masked this, but raw status was wrong). Fix (return instead of throw): the transaction callback now returns an `INVITATION_EXPIRED` sentinel after the conditional EXPIRED update, the transaction commits, and the service throws the same `BadRequestError("Invitation has expired")` afterwards, so the API still returns **400** with the same message. Regression test: `workspace-invitation.lifecycle.integration.test.ts` "persists EXPIRED when an invitation expires between the initial check and the acceptance claim (DATA-06)" reads PostgreSQL directly and asserts the committed status is EXPIRED; the service unit test asserts the transaction resolves with the sentinel. | No further fix needed. |
| DATA-07 | **Resolved** (sessions and OTPs; notifications open) | `auth.repository.ts`, `lib/retention-cleanup.ts`, `server.ts`, `schema.prisma` (Session) | Root cause: nothing ever deleted `sessions`, `email_verifications` or `password_resets` rows. Every login, refresh rotation and OTP issue added rows indefinitely. Policy implemented: delete rows with `expiresAt < cutoff`, where the cutoff is the run's start time and the comparison is strict, so rows expiring exactly at the cutoff are kept. This covers sessions whether revoked or active, and OTPs whether consumed or unconsumed. Unexpired rows are always kept, including unexpired revoked sessions, which refresh-token reuse detection needs. This is safe because `refreshSession` rejects an expired refresh JWT before the DB lookup, and `Session.expiresAt` equals the JWT's `exp`. Each table is cleared with one bulk `deleteMany`, which is idempotent and safe across multiple instances. The job runs once at startup (not awaited, started before `listen`) and then every 24h on an unref'd interval, with an in-process overlap guard; failures are logged and never crash the process. The interval is cleared in graceful shutdown before the DB closes. Migration `20261108120000_add_session_expires_at_index` adds `sessions(expiresAt)`; no OTP indexes were added. Notifications are deliberately out of scope. Tests: `lib/retention-cleanup.test.ts` (scheduler, fake timers) and `auth.retention.integration.test.ts` (delete/preserve cases, reuse detection, OTP rotation/attempt/lock). Verified locally: `tsc --noEmit` clean; scheduler 8/8; auth unit 107/107; DATA-07 integration 9/9; SEC-04 session-revocation 7/7; OTP integration 15/15 (3 tests first failed on Neon connection drops, then passed when rerun). | No further fix needed for sessions and OTPs. Notification retention remains open. |
| DATA-08 | **Resolved** (verified locally: document, folder and workspace deletion, including the deletion-race suite 15/15 and the workspace integration rerun as reported by the user). Residuals (b), (c) and (e) remain separate follow-ups; the restore part of (d) is closed by API-08's document-first lock | `comment.service.ts` `createComment`; `document.repository.ts`; `folder.service.ts` `deleteFolder`; `document.service.ts` `deleteDocument`; `workspace.service.ts` `deleteWorkspace`; `workspace.repository.ts` | Root cause: comments have no FK to documents and `createComment` ran as separate statements with no transaction and no lock on the document. Each deletion's comment cleanup DELETE only sees comments committed before that statement starts, so a comment validated before a deletion committed, but inserted after the cleanup statement began, survived as an orphan. The window was the whole `createComment` flow, several round trips. Related: a folder deletion did not lock its documents, so `moveDocument` could move one out of the subtree after it was enumerated; its comments were deleted while the document survived. **Implemented:** (1) `createComment` runs in one transaction (`{ maxWait: 10000, timeout: 10000 }`): `lockByIdForMemberForKeyShare` (a membership-scoped `SELECT … FOR KEY SHARE OF d`, the same visibility as `findByIdForMember`, so SEC-08's 404 holds and non-members take no lock), then `resolveDocumentAccess(…, tx)`, then `commentRepo.create(…, tx)`. (2) `deleteDocument`: logic unchanged (it already deletes the document row before a separate comment-cleanup statement); transaction budget raised to the 10s convention because it can now wait on a comment's lock. (3) `deleteFolder` step 5 is now `lockIdsByFolderIdsForUpdate` (`ORDER BY id FOR UPDATE`), a separate statement before the comment cleanup. Lock order: membership → folders → documents, the same order the existing cascade already used, which also blocks moves out of the subtree. (4) `deleteWorkspace` (Option B), each step a separate statement inside the existing 10s transaction: workspace row `FOR NO KEY UPDATE` (404 if it is already gone) → all memberships `ORDER BY id FOR UPDATE` → all documents `ORDER BY id FOR UPDATE` → `deleteByWorkspaceDocuments` → delete (cascades and notification SET NULL unchanged). `NO KEY UPDATE` was chosen over `FOR UPDATE` because `changeMemberRole`, `transferOwnership` and `setDocumentAccess` (membership row → notification insert) and invitation acceptance (invitation row → membership insert) take `FOR KEY SHARE` on the workspace row after holding a row that deletion needs. `FOR UPDATE` would have closed those cycles for the whole transaction; `NO KEY UPDATE` does not conflict with `FOR KEY SHARE`. It still serializes with `moveFolder` (same mode, also taken first) and with renames. Locking memberships before documents matches `deleteFolder` and makes single-row membership lockers wait while holding nothing. (5) `createDocument` (the only document-creation path) keeps its membership, role and folder pre-checks unchanged, then runs `lockWorkspaceForShare` (`SELECT … FOR SHARE`, the first statement) and the insert in one transaction (`{ maxWait: 10000, timeout: 10000 }`); a missing workspace gives the existing 404 "Workspace not found", and the P2003 → "Folder not found" mapping still applies to errors from the transaction. `FOR SHARE` conflicts with deletion's `FOR NO KEY UPDATE` (and with `moveFolder` and renames, so creation briefly serializes with them), but not with other creations or `FOR KEY SHARE`. **Residual limitations:** (a) **Closed by (5), pending local verification.** Previously a document created during a workspace deletion (an insert's `FOR KEY SHARE` is not blocked by `NO KEY UPDATE`) and commented on after the comment cleanup, while the final DELETE waited on a concurrent `FOR KEY SHARE` holder, left an orphan comment, and this was reproduced deterministically. Now either the creation commits before the deletion's workspace lock, so the deletion's later document-lock statement sees and removes the document and its comments, or the creation waits and gets 404. The test for that window now asserts the 404 and no orphan. New trade-off: a continuous stream of creations can delay a deletion, because compatible `FOR SHARE` requests do not queue behind a waiting `NO KEY UPDATE`. That is a delay, not a deadlock. (b) Invitation acceptance can still deadlock with the final DELETE statement (invitation row → workspace `FOR KEY SHARE` vs workspace → invitation cascade); this is the same window as before the fix. (c) `transferOwnership` updates its two membership rows in actor → target order, not ID order, so it can deadlock with the sorted membership lock when the target's ID is lower; this is a one-statement window, narrower than the pre-fix workspace-row cycle. (d) Writers that hold a document's child row and then need `FOR KEY SHARE` on the document can deadlock with the document locks of folder and workspace deletion, as they already could with the cascade (now over a longer window): `restoreVersion` (content row → version insert) and chat messages referencing a document (chat row → document). (e) The pre-existing `moveDocument`-within-a-deleted-subtree deadlock is unchanged. PostgreSQL detects every deadlock listed here and aborts one transaction (40P01); none hangs or corrupts data. Tests: `comment.deletion-race.integration.test.ts` (deterministic `pg_blocking_pids`: both orderings for document, folder and workspace deletion; move-out vs folder deletion; folder vs workspace deletion in both orders; role change vs workspace deletion in both orders; invitation acceptance during workspace deletion; document creation vs workspace deletion in both orders, plus the former residual window); updated `comment.service.test.ts`, `folder.test.ts`, `folder.delete-authz.routes.test.ts`, `document.existence.sec08.routes.test.ts`, `workspace.service.test.ts`, `workspace.routes.test.ts`, `document.test.ts`. | No further fix needed for DATA-08. Optional follow-ups: sort `transferOwnership`'s two membership updates by ID. (The suggested `restoreVersion` document lock is done by API-08, using `FOR NO KEY UPDATE`.) |
| REL-03 | **Resolved** (verified locally: `tsc --noEmit` clean; middleware, workspace and comment service unit tests and the related HTTP route tests pass) | `middleware/error.middleware.ts`; `workspace.service.ts` `updateWorkspace`; `comment.service.ts` `updateComment` / `deleteComment` | Originally: P2025 from `workspace.update` and `comment.update/delete` returned 500. The P2003 document create/move vs folder deletion race was already fixed locally by DATA-04. The investigation found more gaps, all returning 500: (a) plain pg/pg-pool `Error`s with no code, which `@prisma/adapter-pg` rethrows unconverted (`Connection terminated unexpectedly`, `Connection terminated`, `Connection terminated due to connection timeout`, `timeout exceeded when trying to connect`, the adapter-mode equivalent of P2024); (b) P2037 too many connections (the adapter kind is `TooManyConnections` and SQLSTATE 53300 is in `originalCode`, not `code`); (c) P2028 "Unable to start a transaction in the given time"; (d) P2034 deadlock/serialization failure (40P01/40001 → `TransactionWriteConflict`). **Implemented:** (1) `isDatabaseConnectionError` now also classifies P2037, P2028 *only* with the transaction-start-timeout message, and the pg/pg-pool messages (substring match, still behind the permanent-auth message exclusions). These return the existing 503 with `Retry-After: 2`. Other P2028 errors ("Transaction already closed", expired transaction) stay 500. (2) `errorHandler` maps `PrismaClientKnownRequestError` P2034 to **409** "The request conflicted with a concurrent operation. Please try again.", and logs only `{ errorCode, method, path }` at warn. (3) Local P2025 → 404: `updateWorkspace` → "Workspace not found"; `updateComment` / `deleteComment` → "Comment not found". All other errors are rethrown unchanged. **Deliberately not mapped globally:** P2002, P2003, P2025 (resource-specific meaning; a global mapping would hide integrity bugs). P2014, P2000, P2007, P2011, `PrismaClientValidationError` and unrelated P2028 keep the generic 500 path. Existing local P2002/P2003 mappings and the version-number retry are unchanged. Tests: `error.middleware.test.ts` "Prisma and pg error mapping (REL-03)"; P2025 and rethrow cases in `workspace.service.test.ts` and `comment.service.test.ts`. | No further fix needed for REL-03. **Follow-up (separate investigation):** P2003 when a parent document is deleted mid-request (`setDocumentAccess`, document-content `getOrCreate`, `createVersion`), and whether `getOrCreate`'s `upsert` can raise P2002 under concurrent first reads. |
| CFG-01 | Confirmed. **Resolved (example and drift guard)**: verified locally (reported by the user: `env-example.test.ts`, env, CORS and mail config suites pass; `tsc --noEmit` clean). Deferred follow-up: remove the unused reset-token code and `JWT_RESET_SECRET` | `.env.example`, `lib/jwt.ts`, `config/env.ts` | `.env.example` omits all `MAIL_*` vars and `JWT_RESET_SECRET`, yet `env.ts` requires them, so a fresh clone exits at startup. `signResetToken`/`verifyResetToken`/`JWT_RESET_SECRET` are unused (reset is OTP-based). | Complete the example; delete the dead reset-token code and its env var. Implemented: `.env.example` now lists every required variable (incl. `JWT_RESET_SECRET`, `OTP_HMAC_SECRET` and all `MAIL_*`), documents the optional token lifetimes, the `NODE_ENV="production"` rule, the distinct-secret rule and a per-secret generation command; all four secrets and `MAIL_USER`/`MAIL_PASS` are blank, so a copied example fails validation instead of running with published secrets (the two old JWT placeholders passed validation). New `src/config/env-example.test.ts` derives the required keys from `envSchema.shape` and guards both properties. No validation or code changes. **Not done (deferred):** deleting the unused reset-token code and `JWT_RESET_SECRET`. |
| CFG-02 | Confirmed. **Resolved** (scripts verified locally, reported by the user: `npm run typecheck` and the unit-only `npm test` pass; the GitHub Actions **Backend** workflow ran green on GitHub after the work was merged into `main`) | `package.json`, `.gitignore` | `src/generated/prisma` is gitignored, but there is no `prisma generate` / `postinstall` script, so a fresh clone fails `tsc`. No lint script, no CI. | Add a `postinstall` or `prebuild` generate step. Implemented: scripts `prisma:generate`, `prisma:migrate:deploy`, `prebuild` (runs `prisma generate`), `typecheck` (`tsc --noEmit`); `test` now excludes `*.integration.test.ts`, which moved to `test:integration` (`--no-file-parallelism`). No `postinstall`: the Prisma CLI is a devDependency, so it would break `npm ci --omit=dev`. New `.github/workflows/backend.yml` (repository root): disposable `postgres:16` service (`collabdocs_test`), throwaway per-run secrets, then `npm ci` → generate → typecheck → unit tests → build → `prisma migrate deploy` → integration tests. No new dependency; lockfile unchanged. Lint script not added (no linter is installed). |
| MAINT-01 | Confirmed. **Resolved** (verified locally, reported by the user: `tsc --noEmit` clean, `npm test` passes, `npm run dev` starts with the existing `.env`) | See list | Dead code: `lib/response.ts` `sendError` (its `error.code` shape also differs from `errorHandler`); `folderRepository.isDescendant`; `documentAccessRepository.upsertAccess`; `notificationService.createNotifications`; `cancelInvitationParamSchema`; `sharedDocumentRouter`; `sharedWithMeQuerySchema`. | Remove. Implemented: all seven removed, with the tests and mock entries that only exercised them. Also removed the CFG-01 follow-up: `signResetToken`, `verifyResetToken`, `ResetTokenPayload`, and the `JWT_RESET_SECRET` / `JWT_RESET_EXPIRES_IN` settings (schema, distinct-secret pairs now 3, `.env.example`, test env defaults, CI secret loop, env/CORS/env-example tests). A leftover `JWT_RESET_SECRET` in a real `.env` is ignored (new test). |
| MAINT-02 | Confirmed. **Membership check and cursor codec: Resolved** (verified locally, reported by the user: `npm run typecheck` clean, `npm test` passes, in-memory chat delivery socket suite passes; Neon `membership-cleanup` and `document-access.last-modified` pass and `comment.deletion-race` DATA-08 suite passes on re-run once Neon was reachable, after an earlier run lost 2 tests to "Can't reach database server" in the connection warm-up). Dependency injection: deferred | Services | Dependency injection is inconsistent: memberships, document-access, comments, chat, invitations, and notifications use constructor injection; documents, folders, content, versions, workspace, and auth import singletons, which makes them harder to unit test. `getMembershipOrThrow` is duplicated in 5 services. The chat and notification cursor codecs are near-identical. | Converge gradually as each file is touched. Implemented: (1) new `memberships/membership.guard.ts` `getMembershipOrThrow(repo, workspaceId, userId, client?)` (404 "Workspace not found"). It takes the repository as an argument, so each service keeps its injected or singleton instance and existing mocks apply; `client` is forwarded only when given, so `findMembership` receives the same arguments as before. It replaces the private copies in document, folder, document-access and chat services, the inline check in `folder.service` `deleteFolder`, and the 5 inline actor checks in `membership.service`. (2) New `lib/pagination-cursor.ts` holds the `{ createdAt, id }` base64url cursor and its strict decoder; the chat, notification and comment pagination files keep their exported names and constants as thin wrappers (chat keeps its encoder input check). Same queries, errors and cursor format. New `membership.guard.test.ts`; existing tests unchanged. **Not changed:** the invitation service (`invitationRepo.findWorkspaceMembership`) and workspace service (`workspaceRepository.findMembership`, different shape, no transaction client) lookups, and target-membership checks (different messages). **Deferred:** converting the 7 singleton-importing services to constructor injection (test-only benefit, large test rewrite); converge as each is touched. |
| MAINT-03 | Confirmed. **Service re-parsing: Resolved** (verified locally, reported by the user: `npm run typecheck` clean, `npm test` passes, Neon `workspace-invitation.lifecycle`, `membership-cleanup` and `comment.deletion-race` integration suites and the in-memory chat delivery socket suite pass). Controller input source: deferred | `workspace-invitation.service.ts`, `workspace-chat.service.ts` | Validation is repeated: services re-parse already-validated input, and chat re-checks content length. Controllers mix `req.body`/`req.params` with `res.locals`. | Pick one source (`res.locals`) and stop re-parsing in services. Implemented: both services are called only by their controllers, behind route schemas, and now take the validators' output types without parsing again. Invitation service: the four `.parse` calls removed; `listReceivedInvitations` / `listWorkspaceInvitations` take a required query (defaults already applied by the route schema). Chat service: the duplicate empty / 5000-character / trim checks and the ID `.trim()`s removed; its own `SendMessageInput` / `GetMessagesQuery` copies replaced by the validator's types. No HTTP behavior change. Tests: service tests that only exercised the removed checks deleted (already covered by validator and route tests, incl. HTTP email normalization in `workspace-invitation.enumeration.test.ts`); list calls pass the defaulted query; the lifecycle integration test sends its un-normalized emails through `createWorkspaceInvitationSchema`, as the route does. **Kept:** `notification.service.ts` parsing (NOTIF-02: internal-input checks return 500 by design). **Deferred:** controllers reading only `res.locals`. Today it is style only: `validate()` also writes the parsed body to `req.body`, no params schema read via `req.params` transforms its value, and no controller reads raw `req.query`. Converge as each controller is touched, as for MAINT-02. |
| MAINT-04 | Confirmed. **Resolved** (verified locally, reported by the user: `npm run typecheck` clean, `npm test` passes, the in-memory delivery and membership-revocation socket suites and the Neon join-race and session-revocation suites pass, `npm run dev` starts with no error) | `lib/socket.ts`, `middleware/socket-auth.middleware.ts` | Infrastructure depends on modules (`lib/socket` imports the chat handler; middleware imports `userRepository`). There is no cycle today, but every future real-time module would have to edit `lib/socket.ts`. | Register socket handlers from `server.ts` (composition root). Implemented: `lib/socket.ts` no longer imports any feature module. `initSocketServer(httpServer, options?, connectionHandlers = [])` takes a list of `SocketConnectionHandler`s and runs them in order for each authenticated socket, after the `userId` check and the personal-room join (rejected sockets still reach none). A handler that throws is logged ("Socket connection handler failed") and does not stop the others. The list lives in new `src/socket-handlers.ts` (currently only workspace chat); `server.ts` passes it. A new real-time module adds one entry there. **Kept:** `socket-auth.middleware`'s `userRepository` import (authentication needs the user lookup; moving it would only add indirection). Tests: `socket.test.ts` rejected-socket tests now assert an injected probe handler never runs; new tests for every handler running once, a throwing handler being logged without blocking the next, and no handlers by default. The five suites that use chat pass `socketConnectionHandlers`. |
| MAINT-05 | Confirmed. **Resolved** (verified locally, reported by the user: `tsc --noEmit` clean, `npm test` passes, Neon `document-access.last-modified.integration.test.ts` 8/8; the `authz02` integration suite passes on re-run once Neon was reachable, after two earlier runs that could not reach Neon) | `document-access.repository.ts` `createAccess` | An overloaded `sharedByIdOrClient` parameter that inspects its type at runtime. | Use explicit parameters. Implemented: `createAccess(documentId, userId, role, sharedById: string \| null, client = prisma)`; the body is a single `create` (null stores NULL, as omitting did). The one caller (`document-access.service.ts`) already passed this order and is unchanged; `upsertAccess`, the other overloaded method, was removed in MAINT-01. Repository tests updated, plus a test that the fifth argument is the client used. |
| RT-02 | Missing feature. **Resolved (P1 + P2)**: verified locally (reported by the user: unit, route, socket and Neon integration suites pass; `tsc --noEmit` clean) | `notification.socket-emitter.ts`; `membership.service.ts`, `workspace-invitation.service.ts`, `document-access.service.ts`, `workspace.service.ts` | No real-time push for notifications, role changes, override changes, invitation acceptance, or workspace deletion. Sockets of a deleted workspace are not told. | Emit to `user:<id>` post-commit, reusing the existing emitter pattern. Implemented: every persisted notification (role change, ownership transfer, invitation received, override created/changed/removed) is pushed as `notification:created` (`NotificationDTO`) after commit; workspace deletion sends `workspace:membership:revoked` with reason `WORKSPACE_DELETED` (with chat-room eviction) to every locked member after commit. Remaining: a membership inserted by a concurrent invitation acceptance after the deletion's membership lock is cascaded without an event (DATA-08 locking unchanged). Deferred (P3): invitation accepted/declined/cancelled, rename, read-state sync. |
| RT-03 | Improvement. **Resolved (backend contract)**: verified locally (reported by the user: emitter, service, route, in-memory Socket.IO delivery and related chat suites pass; `tsc --noEmit` clean) | `workspace-chat.emitter.ts` | The sender receives its own message both in the REST response and via broadcast (needed for multi-tab), so clients must deduplicate by `id`. | Document the contract for the frontend. Done in backend: delivery through both REST (201 `{ success, data }`) and Socket.IO is intentional; broadcasts go to the whole workspace chat room with the sender's sockets (all tabs/devices) included and nothing excluded; both paths carry the same `message.id`. Required client contract: store messages keyed by `id` and insert-or-replace from both paths (also on reconnect/REST re-fetch); apply `chat:message:deleted` idempotently by `messageId`. Documented in `workspace-chat.emitter.ts`; backend delivery covered by emitter, service, route and in-memory Socket.IO regression tests. No frontend chat client exists yet, so client-side deduplication is not implemented. |
| AUTH-03 | Confirmed | `auth.service.ts` `login`/`refreshSession` | `Session.expiresAt` and cookie `maxAge` are hardcoded to 7 days, independent of `JWT_REFRESH_EXPIRES_IN`. | Derive both from the configured value. |

---

## 6. Database and Data Integrity Findings

**Verified correct:**
- Transactional OCC on content (`updateManyAndReturn` with `revision`).
- Restore atomicity (content update + version insert in one transaction).
- Optimistic role locks on membership update/delete/transfer.
- Invitation acceptance (conditional claim + membership create in one transaction, P2002 mapped).
- Notification writes on the caller's transaction.
- Refresh rotation claim (`updateMany … revokedAt: null`).
- `getOrCreateChat` using `ON CONFLICT DO NOTHING`.
- The monotonic read cursor.

**Deletion behavior traced end to end:**

| Event | Result | Finding |
|---|---|---|
| Delete document | Content, versions, and access rows cascade; notifications/chat references set to NULL; comments deleted in the same transaction | Correct |
| Delete folder | Subfolders and **all nested documents** cascade; comments orphaned | DATA-03, DATA-04 |
| Delete workspace | Memberships, folders, documents, invitations, and chat cascade; notifications set `workspaceId` to NULL; comments orphaned; sockets not informed | DATA-03, RT-02 |
| Remove member / leave | Overrides in that workspace deleted, then membership deleted (one transaction), then post-commit socket eviction. Chat read state and authored content are retained | Correct, apart from DATA-05 and RT-01 |
| Role change | Overrides become dormant (promotion) or reactivate (demotion) by design | Correct |
| User deletion | No endpoint exists. The schema cascades sessions, memberships, comments, and invitations; sets NULL for chat sender, version creator, notification actor, and `sharedBy` | Missing feature; schema is coherent |

Other database findings: DATA-01 (version retry), DATA-02 (folder cycles), DATA-05 (override/membership race), DATA-07 (retention), API-08 (stale `updatedAt`).

---

## 7. Security and Authorization Findings

**Authentication:** SEC-01 (OTP brute force / no rate limiting), AUTH-01 (token collision), AUTH-02 (refresh cookie clearing), SEC-04 (post-revocation validity), SEC-05 (bcrypt truncation), SEC-06 (login timing), SEC-09 (token type confusion), SEC-10 (OTP hashing), SEC-03 (unsafe defaults).

**Verified correct:**
- bcrypt cost 10.
- jsonwebtoken v9 restricts algorithms for string secrets (no `alg: none`).
- Refresh token is an HttpOnly, SameSite=Lax cookie scoped to `/api/auth`; only its hash is stored.
- Reuse detection outside the 15-second window revokes all sessions.
- Password change/reset revoke all sessions.

**Authorization consistency matrix (effective role → capability):**

| Operation | Enforcement | Uses resolver? | Issue |
|---|---|---|---|
| Read content / versions / comments | `canRead` | Yes | — |
| Edit content, create/restore version | `canEdit` | Yes | — |
| Comment create/update/delete | `canComment` + author check | Yes | No admin moderation (missing feature) |
| Rename / move / **delete document** | workspace role ≠ VIEWER | **No** | **AUTHZ-01** |
| Delete folder (and nested documents) | workspace role ≠ VIEWER | No | DATA-04 |
| Share document | admin, or document EDITOR for new VIEWER/COMMENTER overrides | Partial | **AUTHZ-02**, API-06 |
| Chat send/read/join | any member | n/a | RT-01 |
| Chat delete | author, or OWNER/ADMIN | n/a | — |
| Invite / cancel / list invitations | OWNER/ADMIN | n/a | SEC-02 |

**IDOR:** No cross-tenant read/write was found. Repositories consistently compound `workspaceId` into lookups, notifications are scoped by `recipientId`, chat messages by `chatId`, and invitation responses check `inviteeId`. Remaining oracles: SEC-02 and SEC-08.

**Injection:** The only raw SQL is the two folder CTEs, both using parameterized `$queryRaw` tagged templates. No injection risk was found.

---

## 8. API and Business Logic Findings

Covered above: AUTHZ-01, AUTHZ-02, REL-01, REL-02, PERF-01 (401-for-404 side effect), API-01…API-10, NOTIF-01/02, AUTH-03.

Additional observations, verified and judged acceptable:
- Replying to your own chat message is rejected (`sendMessage`). This is unusual; confirm it is the intended product rule.
- Invitations created by an OWNER/ADMIN who is later removed or demoted remain acceptable. Consider whether a pending invitation should be cancelled when the inviter loses authority.
- `transferOwnership` notifies only the new owner; the demoted former owner gets no notification.

---

## 9. Real-Time Communication Findings

**Verified correct:**
- The handshake rejects missing, invalid, or expired tokens and deleted users, with a bounded single retry on database blips.
- Per-socket expiry timer: 32-bit timer safe, one timer per socket, cleaned up on disconnect.
- Personal room joined per socket, so multi-tab works and revocation reaches all of a user's sockets.
- Room names are server-constructed.
- `chat:join` re-checks `socket.connected` around awaits.
- Emitters never throw into the REST flow; a failed broadcast does not fail a committed write (by design).
- Shutdown closes Socket.IO before the database.

**Issues:** RT-01 (join/eviction race), SEC-04 (sockets survive password change), RT-02 (no notification or workspace-deletion events), RT-03 (dedup contract).

**Delivery semantics:** At-most-once broadcast after commit, with no replay. Clients must re-fetch over REST on reconnect (keyset pagination supports this). This is acceptable for chat. For future document collaboration, the current OCC `revision` model gives a reconnect anchor, but real-time co-editing will need a different conflict strategy than whole-document PUT.

**Scaling note:** `socketsLeave`/room broadcasts are single-process only. That is correct for the current deployment; do not add a Redis adapter until there is more than one instance.

---

## 10. Performance Findings

| ID | Verified? | Finding |
|---|---|---|
| PERF-01 | Yes (empirically). **Resolved** (per-request guard + per-route invitation auth; verified locally) | `authenticate` runs up to 7× per request (6 extra user queries on chat routes). |
| PERF-02 | Yes | Document-centric routes run `findByIdUnscoped` + membership + `findById` + override lookup: 4 queries where 2–3 would do. Minor. |
| PERF-03 | Yes | Every chat request runs `getOrCreateChat` (`createMany` + `findUnique`): 2 extra queries per call. Minor; could create the chat once on workspace creation. |
| PERF-04 | Yes | Unbounded lists: documents, folders, comments, members, and versions without `limit`. Not a problem at current scale; add default limits before large workspaces exist (see API-03). |
| — | Checked | Indexes match query patterns: notification keyset `(recipientId, createdAt DESC, id DESC)`, chat `(chatId, createdAt DESC, id DESC)`, version `(documentId, versionNumber)` unique, membership composite unique. `getDocumentAccess` is N+1-free. No missing-index problem was found. |

Caching, queues, and additional infrastructure are **not** justified by anything observed.

---

## 11. Testing Gaps

**Suite overview:** 39 test files, ~25.6k lines. Strong coverage for document-access, memberships, chat, invitations, notifications, versions, and comments, including real-database integration tests and a real Socket.IO revocation test. Not executed during this audit, because the integration tests write and delete rows in the shared database (see TEST-10).

| ID | Gap | Why it matters |
|---|---|---|
| TEST-01 | **No tests for auth, user, workspace** | SEC-01, AUTH-01, AUTH-02 are untested areas. Needed: OTP lifecycle, attempt exhaustion under concurrency, rotation race, reuse detection, grace window, cookie behavior, change/reset revocation, workspace update/delete permissions. |
| TEST-02 | No test for a document editor sharing VIEWER with a workspace EDITOR | Would have caught AUTHZ-02 (existing editor-share tests use VIEWER targets only). |
| TEST-03 | No test that a restricted EDITOR cannot delete/rename/move a document | Would have caught AUTHZ-01. |
| TEST-04 | `document-version.integration.test.ts` "concurrent checkpoints" only asserts `successes >= 1`, and only fails if the race actually occurs (`Promise.all` rejects on raw P2002) | Race-dependent and weak, so it cannot reliably detect DATA-01. Add a unit test with an adapter-shaped P2002 error. |
| TEST-05 | No concurrent folder-move or cycle test | DATA-02. |
| TEST-06 | No folder/workspace-deletion comment-cleanup test | DATA-03. |
| TEST-07 | No error-middleware tests for body-parser errors or Prisma P2025/P2003 | REL-02, REL-03. |
| TEST-08 | No test of email failure after commit | REL-01. |
| TEST-09 | No `chat:join` vs revocation interleaving test; no socket disconnect-on-password-change test | RT-01, SEC-04. |
| TEST-10 | Integration tests run against the **shared development database**: the allowlist includes the Neon dev host, Vitest runs files in parallel by default, and isolation relies on email/name prefixes | Risk of interference between files and with dev data; a crashed run leaves residue. Prefer a dedicated test database (or schema) and `fileParallelism: false` for `*.integration.test.ts`. **Step 1 verified locally** (reported by the user: `tsc --noEmit` clean, `npm test` passes, Neon `folder.move` and `auth.session-revocation` integration suites pass with the shared guard): optional `TEST_DATABASE_URL` (applied in `src/test/env-defaults.ts`, documented in `.env.example`) makes every test run use a dedicated database instead of the dev `DATABASE_URL`; unset, behavior is unchanged. The 21 copied guards are replaced by one shared `src/test/assert-test-database.ts`, so a new test host is one allowlist entry. Sequential runs were already enforced by `npm run test:integration` (CFG-02), and CI uses its own database. **Step 2 Resolved** (verified locally, reported by the user: test branch migrated with `prisma migrate deploy`, "No pending migrations"; `npm run typecheck`, `npm test` and the full `npm run test:integration` pass against the test branch): the allowlist now holds only the dedicated Neon `test` branch (pooled and direct endpoints, `/neondb`); the dev branch hosts were removed, so integration tests refuse to run against dev. Integration runs now require `TEST_DATABASE_URL` (or a local database) and the test branch migrated with `prisma migrate deploy`. |
| TEST-11 | All tests import `config/env.ts`, which requires every `MAIL_*` variable plus `DATABASE_URL` | Unit tests cannot run without a full `.env`; blocks CI. **Resolved** (verified locally, reported by the user: `tsc --noEmit` clean; `npm test` green both with `.env` and with `DOTENV_CONFIG_PATH` pointed at a missing file): new Vitest setup file `src/test/env-defaults.ts` (registered in `vitest.config.ts`) loads `.env` first, then fills only missing or empty variables: random per-run secrets, placeholder mail settings, and a `DATABASE_URL` on the reserved `.invalid` host that the integration-test safety guards reject. Real `.env` values always win. CI was already unblocked by CFG-02's workflow env. |
| TEST-12 | No CI configuration (no `.github/`) | Nothing enforces the suite or `tsc`. **Resolved** (reported by the user: the `.github/workflows/backend.yml` **Backend** workflow ran green on GitHub after the merge into `main`; it runs typecheck, unit tests, build, `prisma migrate deploy` and the integration tests on a disposable Postgres for every push to `main` and every PR touching `backend/**`). |

---

## 12. Recommended Fix Roadmap

Order balances severity, likelihood, blast radius, and dependencies. Each step is independently shippable.

| # | Issue(s) | Why now | Depends on | Size |
|---|---|---|---|---|
| 1 | **TEST-01** (auth tests, starting with the areas below) | Safety net for steps 2–4 | — | M |
| 2 | **SEC-01** atomic attempt consumption | Account-takeover path; small, contained change | 1 | S |
| 3 | **SEC-01** rate limiting + reissue cooldown | Completes brute-force/flooding protection | 2 | S–M |
| 4 | **AUTH-02** conditional cookie clearing | High-likelihood logout bug | 1 | S |
| 5 | **AUTH-01** `jti` on refresh tokens | One-line fix, removes 500s | 1 | XS |
| 6 | **AUTHZ-01** resolver in document rename/move/delete | Data-loss authorization bypass | — | S |
| 7 | **AUTHZ-02** forbid non-upgrading shares by non-admins | Peer privilege reduction | — | S |
| 8 | **DATA-04** decide folder-delete rule (ties to 6) | Same bypass via folders | 6 | S–M |
| 9 | **DATA-01** adapter-aware P2002 detection | Restores the intended retry | — | XS |
| 10 | **REL-02** + **REL-03** error mapping | Cheap; correct status codes | — | S |
| 11 | **REL-01** non-fatal post-commit email | Fixes broken OTP state and the oracle | — | S |
| 12 | **SEC-03** explicit `NODE_ENV`; **CFG-01/02** env example, generate script | Deployment safety | — | XS |
| 13 | **PERF-01** single authentication pass; fix 401-for-404 | Removes up to 6 queries per request | — | S |
| 14 | **DATA-03** comment cleanup (FK or transaction cleanup) | Orphan prevention | 8 | S |
| 15 | **SEC-02** invitation response shape (product decision) | Enumeration | — | S |
| 16 | **DATA-02** per-workspace advisory lock for folder moves | Low likelihood, severe | — | S |
| 17 | **RT-01**, **SEC-04** socket re-check and disconnect on password change | Real-time revocation hardening | — | S |
| 18 | **API-01** CORS/proxy strategy | Before frontend integration | — | XS |
| 19 | Low-priority table (Section 5), TEST-10/11/12 | Cleanup and hygiene | — | — |

---

## 13. Overall Assessment

CollabDocs' backend is **structurally sound and unusually deliberate** about concurrency and tenant isolation. Most transactional workflows are correct, and the real-time layer handles its connection lifecycle carefully. Nothing found enables unauthenticated access or cross-tenant data exposure.

The main risks are concentrated in **three places**:

1. **Authentication hardening** (SEC-01, AUTH-01, AUTH-02, REL-01). These are the most exposed endpoints, and they are the only major module with no tests. Fix these first.
2. **Inconsistent permission enforcement at the document boundary** (AUTHZ-01, AUTHZ-02, DATA-04). The central resolver exists, but the document metadata and folder services bypass it, and the sharing rule does not prevent downgrades. These bugs turn a "read-only" restriction into "can delete".
3. **Assumptions that no longer hold under Prisma 7 and Express routing** (DATA-01, PERF-01). Error-shape and middleware-mounting assumptions silently changed behavior while the code still looks correct.

None of these require architectural change, new infrastructure, or a rewrite. Each roadmap item is a contained fix inside the existing conventions.
