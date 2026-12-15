import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { workspaceInvitationRepository } from "./workspace-invitation.repository.js";
import { notificationService } from "../notifications/notification.service.js";
import {
  WorkspaceRole,
  WorkspaceInvitationStatus,
} from "../../generated/prisma/client.js";
import type { RawWorkspaceInvitationRecord } from "./workspace-invitation.dto.js";

// SEC-02 HTTP contract: real routes, validation, controller, service and DTO mapping.
// Only persistence (Prisma, invitation repository) and notification persistence are mocked.
const fakeTx = { _isTx: true };

vi.mock("../../lib/prisma.js", () => {
  const client = {
    user: { findUnique: vi.fn() },
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) => callback(fakeTx)),
  };
  return { prisma: client, default: client };
});

vi.mock("./workspace-invitation.repository.js", () => ({
  WorkspaceInvitationRepository: vi.fn(),
  workspaceInvitationRepository: {
    findWorkspaceMembership: vi.fn(),
    findUserByEmail: vi.fn(),
    findUserById: vi.fn(),
    findPendingInvitation: vi.fn(),
    createInvitation: vi.fn(),
    updateStatusIfPending: vi.fn(),
    findById: vi.fn(),
  },
}));

vi.mock("../notifications/notification.service.js", () => ({
  NotificationService: vi.fn(),
  notificationService: { createNotification: vi.fn() },
}));

const mockPrisma = vi.mocked(prisma);
const mockRepo = vi.mocked(workspaceInvitationRepository);
const mockNotif = vi.mocked(notificationService);

const OWNER_ID = "00000000-0000-4000-8000-000000000001";
const EDITOR_ID = "00000000-0000-4000-8000-000000000003";
const REGISTERED_ID = "00000000-0000-4000-8000-000000000002";
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const INVITATION_ID = "22222222-2222-4222-8222-222222222222";
const EMAIL = "target@example.com";
const CREATED_AT = new Date("2026-11-06T12:00:00.000Z");
const EXPIRES_AT = new Date("2026-11-13T12:00:00.000Z");

function invitationRecord(inviteeId: string | null): RawWorkspaceInvitationRecord {
  return {
    id: INVITATION_ID,
    workspaceId: WORKSPACE_ID,
    inviterId: OWNER_ID,
    inviteeId,
    inviteeEmail: EMAIL,
    role: WorkspaceRole.EDITOR,
    status: WorkspaceInvitationStatus.PENDING,
    expiresAt: EXPIRES_AT,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    workspace: { id: WORKSPACE_ID, name: "Engineering" },
    inviter: { id: OWNER_ID, name: "Owner", email: "owner@example.com" },
  };
}

function registeredAccount() {
  return {
    id: REGISTERED_ID,
    email: EMAIL,
    name: "Registered Target",
    passwordHash: "$2b$10$placeholder",
    isEmailVerified: true,
    verifiedAt: CREATED_AT,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  };
}

let server: http.Server;
let baseUrl: string;

async function invite(actorId: string, body: unknown) {
  return fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/invitations`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${signAccessToken({ userId: actorId })}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

/** Arranges a successful creation path; `account` decides whether the email is registered. */
function arrangeCreate(account: ReturnType<typeof registeredAccount> | null) {
  mockRepo.findWorkspaceMembership.mockImplementation(async (_ws: string, userId: string) =>
    userId === OWNER_ID ? ({ id: "mem-owner", role: WorkspaceRole.OWNER } as any) : null,
  );
  mockRepo.findUserByEmail.mockResolvedValue(account as any);
  mockRepo.findPendingInvitation.mockResolvedValue(null);
  mockRepo.createInvitation.mockResolvedValue(invitationRecord(account?.id ?? null));
}

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const address = server.address();
      if (typeof address === "object" && address !== null) {
        baseUrl = `http://127.0.0.1:${address.port}`;
      }
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  // authenticate middleware: every token in these tests belongs to an existing user
  (mockPrisma.user.findUnique as any).mockImplementation(async (args: { where: { id: string } }) => ({
    id: args.where.id,
    email: `${args.where.id}@example.com`,
    name: "Actor",
    isEmailVerified: true,
    createdAt: CREATED_AT,
    tokenVersion: 0,
  }));
});

describe("POST /api/workspaces/:workspaceId/invitations — email enumeration resistance (SEC-02)", () => {
  it("returns byte-identical 201 responses for a registered and an unregistered email", async () => {
    arrangeCreate(registeredAccount());
    const registeredRes = await invite(OWNER_ID, { email: EMAIL, role: "EDITOR" });
    const registeredBody = await registeredRes.text();

    vi.clearAllMocks();
    arrangeCreate(null);
    const unknownRes = await invite(OWNER_ID, { email: EMAIL, role: "EDITOR" });
    const unknownBody = await unknownRes.text();

    expect(registeredRes.status).toBe(201);
    expect(unknownRes.status).toBe(201);
    expect(unknownBody).toBe(registeredBody);

    const data = JSON.parse(registeredBody).data;
    expect(data.invitee).toEqual({ email: EMAIL });
    expect(registeredBody).not.toContain(REGISTERED_ID);
    expect(registeredBody).not.toContain("Registered Target");
  });

  it("persists the unregistered invitation by email with no linked account and sends no notification", async () => {
    arrangeCreate(null);

    const res = await invite(OWNER_ID, { email: "  Target@Example.COM ", role: "VIEWER" });

    expect(res.status).toBe(201);
    expect(mockRepo.createInvitation).toHaveBeenCalledWith(
      expect.objectContaining({ inviteeId: null, inviteeEmail: EMAIL, role: "VIEWER" }),
      fakeTx,
    );
    expect(mockNotif.createNotification).not.toHaveBeenCalled();
  });

  it("notifies a registered invitee exactly once", async () => {
    arrangeCreate(registeredAccount());

    await invite(OWNER_ID, { email: EMAIL, role: "EDITOR" });

    expect(mockNotif.createNotification).toHaveBeenCalledTimes(1);
    expect(mockNotif.createNotification).toHaveBeenCalledWith(
      fakeTx,
      expect.objectContaining({ recipientId: REGISTERED_ID }),
    );
  });

  it("returns the same 409 for a duplicate pending invitation, registered or not, without notifying", async () => {
    const pending = { ...invitationRecord(null), expiresAt: new Date(Date.now() + 60_000) };

    arrangeCreate(registeredAccount());
    mockRepo.findPendingInvitation.mockResolvedValue(pending);
    const registeredRes = await invite(OWNER_ID, { email: EMAIL, role: "EDITOR" });

    arrangeCreate(null);
    mockRepo.findPendingInvitation.mockResolvedValue(pending);
    const unknownRes = await invite(OWNER_ID, { email: EMAIL, role: "EDITOR" });

    expect(registeredRes.status).toBe(409);
    expect(unknownRes.status).toBe(409);
    expect(await unknownRes.text()).toBe(await registeredRes.text());
    expect(mockRepo.createInvitation).not.toHaveBeenCalled();
    expect(mockNotif.createNotification).not.toHaveBeenCalled();
  });

  it("re-invites the same way after an expired pending invitation, registered or not", async () => {
    const expired = { ...invitationRecord(null), id: "33333333-3333-4333-8333-333333333333", expiresAt: new Date(Date.now() - 1000) };

    for (const account of [registeredAccount(), null]) {
      vi.clearAllMocks();
      arrangeCreate(account);
      mockRepo.findPendingInvitation.mockResolvedValue(expired);
      mockRepo.updateStatusIfPending.mockResolvedValue({ count: 1 });

      const res = await invite(OWNER_ID, { email: EMAIL, role: "EDITOR" });

      expect(res.status).toBe(201);
      expect(mockRepo.updateStatusIfPending).toHaveBeenCalledWith(
        expired.id,
        WorkspaceInvitationStatus.EXPIRED,
      );
    }
  });

  it("still reports an existing member with 409 (members are already visible to the inviter)", async () => {
    arrangeCreate(registeredAccount());
    mockRepo.findWorkspaceMembership.mockImplementation(async () => ({ id: "m", role: WorkspaceRole.OWNER }) as any);

    const res = await invite(OWNER_ID, { email: EMAIL, role: "EDITOR" });
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error.message).toBe("User is already a member of this workspace");
  });

  it("rejects an EDITOR with 403 and a non-member with 404, never a success", async () => {
    mockRepo.findWorkspaceMembership.mockResolvedValue({ id: "mem-editor", role: WorkspaceRole.EDITOR } as any);
    const editorRes = await invite(EDITOR_ID, { email: EMAIL, role: "EDITOR" });

    mockRepo.findWorkspaceMembership.mockResolvedValue(null);
    const outsiderRes = await invite(EDITOR_ID, { email: EMAIL, role: "EDITOR" });

    expect(editorRes.status).toBe(403);
    expect(outsiderRes.status).toBe(404);
    expect(mockRepo.findUserByEmail).not.toHaveBeenCalled();
    expect(mockRepo.createInvitation).not.toHaveBeenCalled();
  });

  it("keeps validation errors for malformed input", async () => {
    const res = await invite(OWNER_ID, { email: "not-an-email", role: "EDITOR" });

    expect(res.status).toBe(400);
    expect(mockRepo.findUserByEmail).not.toHaveBeenCalled();
  });
});
