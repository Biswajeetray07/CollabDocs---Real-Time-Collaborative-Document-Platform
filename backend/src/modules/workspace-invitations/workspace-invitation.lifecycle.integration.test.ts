import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { WorkspaceInvitationService } from "./workspace-invitation.service.js";
import { workspaceInvitationRepository } from "./workspace-invitation.repository.js";
import {
  createWorkspaceInvitationSchema,
  listReceivedInvitationsQuerySchema,
} from "./workspace-invitation.validator.js";
import {
  Prisma,
  WorkspaceRole,
  WorkspaceInvitationStatus,
  NotificationEventType,
} from "../../generated/prisma/client.js";
import { ConflictError, ForbiddenError, BadRequestError } from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// Integration tests — Real PostgreSQL via the app's Prisma client.
// Verifies the invite-by-email model (optional inviteeId, required inviteeEmail)
// across the full lifecycle. Nothing is mocked: real repository, service,
// notification service and database constraints.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-inv-life-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

// ─── Helpers ─────────────────────────────────────────────────────────────────

const service = new WorkspaceInvitationService();

/**
 * MAINT-03: the service trusts route-validated input, so raw input goes through the same
 * schemas the routes use (this is where the email is trimmed and lowercased).
 */
const routeValidated = {
  createInvitation: (raw: { workspaceId: string; email: string; role: WorkspaceRole }) =>
    createWorkspaceInvitationSchema.parse(raw),
  receivedQuery: (raw: Record<string, unknown> = {}) => listReceivedInvitationsQuerySchema.parse(raw),
};

function uniqueEmail(label: string): string {
  return `${TEST_PREFIX}${label}-${randomUUID()}@test.local`;
}

async function createVerifiedUser(email: string, name = "Lifecycle User") {
  return prisma.user.create({
    data: {
      email,
      name,
      passwordHash: PASSWORD_HASH,
      isEmailVerified: true,
      verifiedAt: new Date(),
    },
  });
}

/** A fresh workspace with its own OWNER, so each test is isolated. */
async function createWorkspaceWithOwner() {
  const owner = await createVerifiedUser(uniqueEmail("owner"), "Workspace Owner");
  const workspace = await prisma.workspace.create({
    data: { name: `${TEST_PREFIX}workspace-${randomUUID()}` },
  });
  await prisma.workspaceMembership.create({
    data: { workspaceId: workspace.id, userId: owner.id, role: WorkspaceRole.OWNER },
  });
  return { owner, workspace };
}

async function deleteTestData(): Promise<void> {
  // Workspaces cascade invitations, memberships and chat; users cascade the rest.
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

// ─── Lifecycle ───────────────────────────────────────────────────────────────

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestData();
}, 30_000);

afterAll(async () => {
  await deleteTestData();
}, 30_000);

describe("Workspace invitation lifecycle — invite-by-email (real PostgreSQL)", { timeout: 30_000 }, () => {
  it("invites an unregistered email, then links and accepts it once the account exists", async () => {
    const { owner, workspace } = await createWorkspaceWithOwner();
    const email = uniqueEmail("newcomer");
    const messyEmail = `  ${email.toUpperCase()}  `;

    // 1. Owner invites an email that has no account yet (input deliberately un-normalized)
    const created = await service.createInvitation(
      owner.id,
      routeValidated.createInvitation({
        workspaceId: workspace.id,
        email: messyEmail,
        role: WorkspaceRole.EDITOR,
      }),
    );

    // 2. Persisted by normalized email, unlinked, pending
    const stored = await prisma.workspaceInvitation.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.inviteeEmail).toBe(email);
    expect(stored.inviteeId).toBeNull();
    expect(stored.status).toBe(WorkspaceInvitationStatus.PENDING);
    expect(stored.workspaceId).toBe(workspace.id);
    expect(stored.inviterId).toBe(owner.id);
    expect(created.invitee).toEqual({ email });

    // 3. The invited person now registers (verified account with the same normalized email)
    const newcomer = await createVerifiedUser(email, "Newcomer");

    // 4. The earlier invitation shows up in their received list
    const received = await service.listReceivedInvitations(newcomer.id, {
      status: WorkspaceInvitationStatus.PENDING,
      limit: 20,
      offset: 0,
    });
    expect(received.map((i) => i.id)).toEqual([created.id]);
    expect(received[0].workspaceId).toBe(workspace.id);
    expect(received[0].invitee).toEqual({ email });

    // 5. Accept with the newly registered account
    const accepted = await service.respondToInvitation(newcomer.id, created.id, {
      status: WorkspaceInvitationStatus.ACCEPTED,
    });
    expect(accepted.status).toBe(WorkspaceInvitationStatus.ACCEPTED);

    // 6a. Linked to the accepting account, status updated
    const afterAccept = await prisma.workspaceInvitation.findUniqueOrThrow({ where: { id: created.id } });
    expect(afterAccept.inviteeId).toBe(newcomer.id);
    expect(afterAccept.status).toBe(WorkspaceInvitationStatus.ACCEPTED);

    // 6b. Membership created with the invited role
    const membership = await prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: workspace.id, userId: newcomer.id } },
    });
    expect(membership.role).toBe(WorkspaceRole.EDITOR);

    // 6c. Cannot be accepted again; no duplicate membership
    await expect(
      service.respondToInvitation(newcomer.id, created.id, {
        status: WorkspaceInvitationStatus.ACCEPTED,
      }),
    ).rejects.toThrow(BadRequestError);
    await expect(
      service.respondToInvitation(newcomer.id, created.id, {
        status: WorkspaceInvitationStatus.ACCEPTED,
      }),
    ).rejects.toThrow("Invitation is already accepted");
    expect(
      await prisma.workspaceMembership.count({
        where: { workspaceId: workspace.id, userId: newcomer.id },
      }),
    ).toBe(1);
  });

  it("creates no notification for an unregistered email", async () => {
    const { owner, workspace } = await createWorkspaceWithOwner();
    const email = uniqueEmail("silent");

    const created = await service.createInvitation(owner.id, {
      workspaceId: workspace.id,
      email,
      role: WorkspaceRole.VIEWER,
    });

    const notifications = await prisma.notification.findMany({
      where: { workspaceId: workspace.id, eventType: NotificationEventType.WORKSPACE_INVITATION_RECEIVED },
    });
    expect(notifications).toHaveLength(0);
    const stored = await prisma.workspaceInvitation.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.inviteeId).toBeNull();
  });

  it("does not let a different account accept an unlinked invitation", async () => {
    const { owner, workspace } = await createWorkspaceWithOwner();
    const created = await service.createInvitation(owner.id, {
      workspaceId: workspace.id,
      email: uniqueEmail("intended"),
      role: WorkspaceRole.EDITOR,
    });
    const stranger = await createVerifiedUser(uniqueEmail("stranger"), "Stranger");

    await expect(
      service.respondToInvitation(stranger.id, created.id, {
        status: WorkspaceInvitationStatus.ACCEPTED,
      }),
    ).rejects.toThrow(ForbiddenError);

    const stored = await prisma.workspaceInvitation.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.inviteeId).toBeNull();
    expect(stored.status).toBe(WorkspaceInvitationStatus.PENDING);
    expect(
      await prisma.workspaceMembership.count({ where: { workspaceId: workspace.id, userId: stranger.id } }),
    ).toBe(0);
    const strangerReceived = await service.listReceivedInvitations(
      stranger.id,
      routeValidated.receivedQuery(),
    );
    expect(strangerReceived).toHaveLength(0);
  });

  it("links an already registered invitee at creation, notifies once, and accepts correctly", async () => {
    const { owner, workspace } = await createWorkspaceWithOwner();
    const registered = await createVerifiedUser(uniqueEmail("registered"), "Registered");

    const created = await service.createInvitation(
      owner.id,
      routeValidated.createInvitation({
        workspaceId: workspace.id,
        email: registered.email.toUpperCase(),
        role: WorkspaceRole.VIEWER,
      }),
    );

    const stored = await prisma.workspaceInvitation.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.inviteeEmail).toBe(registered.email);
    expect(stored.inviteeId).toBe(registered.id);
    expect(stored.status).toBe(WorkspaceInvitationStatus.PENDING);

    const notifications = await prisma.notification.findMany({
      where: {
        recipientId: registered.id,
        eventType: NotificationEventType.WORKSPACE_INVITATION_RECEIVED,
      },
    });
    expect(notifications).toHaveLength(1);
    expect((notifications[0].data as { invitationId: string }).invitationId).toBe(created.id);

    const received = await service.listReceivedInvitations(
      registered.id,
      routeValidated.receivedQuery(),
    );
    expect(received.map((i) => i.id)).toEqual([created.id]);

    await service.respondToInvitation(registered.id, created.id, {
      status: WorkspaceInvitationStatus.ACCEPTED,
    });

    const afterAccept = await prisma.workspaceInvitation.findUniqueOrThrow({ where: { id: created.id } });
    expect(afterAccept.inviteeId).toBe(registered.id);
    expect(afterAccept.status).toBe(WorkspaceInvitationStatus.ACCEPTED);
    const membership = await prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: workspace.id, userId: registered.id } },
    });
    expect(membership.role).toBe(WorkspaceRole.VIEWER);
  });

  it("rejects a duplicate pending invitation for the same workspace and email through the service", async () => {
    const { owner, workspace } = await createWorkspaceWithOwner();
    const email = uniqueEmail("duplicate");

    await service.createInvitation(owner.id, { workspaceId: workspace.id, email, role: WorkspaceRole.EDITOR });

    await expect(
      service.createInvitation(
        owner.id,
        routeValidated.createInvitation({
          workspaceId: workspace.id,
          email: email.toUpperCase(),
          role: WorkspaceRole.VIEWER,
        }),
      ),
    ).rejects.toThrow(ConflictError);

    expect(
      await prisma.workspaceInvitation.count({ where: { workspaceId: workspace.id, inviteeEmail: email } }),
    ).toBe(1);
  });

  it("enforces pending uniqueness at the database level (partial unique index)", async () => {
    const { owner, workspace } = await createWorkspaceWithOwner();
    const email = uniqueEmail("db-unique");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const row = {
      workspaceId: workspace.id,
      inviterId: owner.id,
      inviteeId: null,
      inviteeEmail: email,
      role: WorkspaceRole.EDITOR,
      expiresAt,
    };

    const first = await prisma.workspaceInvitation.create({ data: row });

    // Bypassing the service: the database itself must refuse a second PENDING row
    const duplicate = prisma.workspaceInvitation.create({ data: row });
    await expect(duplicate).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    await expect(prisma.workspaceInvitation.create({ data: row })).rejects.toMatchObject({ code: "P2002" });

    // The index is partial: once the first is no longer PENDING, a new pending invitation is allowed
    await prisma.workspaceInvitation.update({
      where: { id: first.id },
      data: { status: WorkspaceInvitationStatus.CANCELLED },
    });
    const replacement = await prisma.workspaceInvitation.create({ data: row });
    expect(replacement.status).toBe(WorkspaceInvitationStatus.PENDING);

    // The same email may be pending in a different workspace
    const other = await createWorkspaceWithOwner();
    await expect(
      prisma.workspaceInvitation.create({
        data: { ...row, workspaceId: other.workspace.id, inviterId: other.owner.id },
      }),
    ).resolves.toBeDefined();
  });

  it("allows exactly one of two concurrent invitations to the same unregistered email", async () => {
    const { owner, workspace } = await createWorkspaceWithOwner();
    const email = uniqueEmail("race");

    const results = await Promise.allSettled([
      service.createInvitation(owner.id, { workspaceId: workspace.id, email, role: WorkspaceRole.EDITOR }),
      service.createInvitation(owner.id, { workspaceId: workspace.id, email, role: WorkspaceRole.EDITOR }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ConflictError);
    expect(
      await prisma.workspaceInvitation.count({
        where: { workspaceId: workspace.id, inviteeEmail: email, status: WorkspaceInvitationStatus.PENDING },
      }),
    ).toBe(1);
  });

  it("persists EXPIRED when an invitation expires between the initial check and the acceptance claim (DATA-06)", async () => {
    const { owner, workspace } = await createWorkspaceWithOwner();
    const invitee = await createVerifiedUser(uniqueEmail("late"), "Late Invitee");

    // A real invitation that is already past expiresAt but still stored as PENDING
    const invitation = await prisma.workspaceInvitation.create({
      data: {
        workspaceId: workspace.id,
        inviterId: owner.id,
        inviteeId: invitee.id,
        inviteeEmail: invitee.email,
        role: WorkspaceRole.EDITOR,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    // Only the FIRST findById (the service's initial, pre-transaction read) sees a future
    // expiresAt, as if the invitation expired after the initial check. Every later call —
    // including the in-transaction re-read — and the real conditional updates and transaction
    // run unmodified against PostgreSQL.
    const realFindById = workspaceInvitationRepository.findById.bind(workspaceInvitationRepository);
    const findByIdSpy = vi.spyOn(workspaceInvitationRepository, "findById").mockImplementationOnce(
      async (id, client) => {
        const record = await realFindById(id, client);
        return record ? { ...record, expiresAt: new Date(Date.now() + 60_000) } : record;
      },
    );

    try {
      const attempt = service.respondToInvitation(invitee.id, invitation.id, {
        status: WorkspaceInvitationStatus.ACCEPTED,
      });
      await expect(attempt).rejects.toBeInstanceOf(BadRequestError);
      await expect(attempt).rejects.toThrow("Invitation has expired");

      // The in-transaction path really ran: the re-read inside the acceptance transaction
      expect(findByIdSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(findByIdSpy.mock.calls[1]![1]).toBeDefined();
    } finally {
      findByIdSpy.mockRestore();
    }

    // Read straight from PostgreSQL: the EXPIRED update committed despite the API error
    const stored = await prisma.workspaceInvitation.findUniqueOrThrow({ where: { id: invitation.id } });
    expect(stored.status).toBe(WorkspaceInvitationStatus.EXPIRED);
    expect(
      await prisma.workspaceMembership.count({ where: { workspaceId: workspace.id, userId: invitee.id } }),
    ).toBe(0);
  });
});
