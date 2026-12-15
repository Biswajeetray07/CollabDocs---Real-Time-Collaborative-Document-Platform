import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { membershipService } from "./membership.service.js";
import { membershipRepository } from "./membership.repository.js";
import { documentAccessRepository } from "../document-access/document-access.repository.js";
import { documentAccessService } from "../document-access/document-access.service.js";
import { workspaceInvitationService } from "../workspace-invitations/workspace-invitation.service.js";
import {
  WorkspaceRole,
  DocumentRole,
  WorkspaceInvitationStatus,
} from "../../generated/prisma/client.js";

// ---------------------------------------------------------------------------
// Integration tests — Real PostgreSQL via app's Prisma client
// ---------------------------------------------------------------------------
// These tests execute against the live database without mocking Prisma,
// proving transactional atomicity, isolation, and rollback semantics.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-memb-clean-";
const OWNER_EMAIL = `${TEST_PREFIX}owner@test.local`;
const TARGET_EMAIL = `${TEST_PREFIX}target@test.local`;
const CONTROL_EMAIL = `${TEST_PREFIX}control@test.local`;
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

let ownerUserId: string;
let targetUserId: string;
let controlUserId: string;

let workspaceAId: string;
let workspaceBId: string;

let docA1Id: string;
let docA2Id: string;
let docB1Id: string;

beforeAll(async () => {
  // Safety check: ensure target is a verified development/test database
  assertTestDatabaseSafety();

  // Clean up any leftover test data
  const leftoverUsers = await prisma.user.findMany({
    where: { email: { startsWith: TEST_PREFIX } },
    select: { id: true },
  });
  if (leftoverUsers.length > 0) {
    const ids = leftoverUsers.map((u) => u.id);
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }

  // 1. Create test users
  const owner = await prisma.user.create({
    data: {
      email: OWNER_EMAIL,
      name: "Workspace Owner",
      passwordHash: PASSWORD_HASH,
    },
  });
  ownerUserId = owner.id;

  const target = await prisma.user.create({
    data: {
      email: TARGET_EMAIL,
      name: "Target Member",
      passwordHash: PASSWORD_HASH,
    },
  });
  targetUserId = target.id;

  const control = await prisma.user.create({
    data: {
      email: CONTROL_EMAIL,
      name: "Control Member",
      passwordHash: PASSWORD_HASH,
    },
  });
  controlUserId = control.id;

  // 2. Create test workspaces
  const wsA = await prisma.workspace.create({
    data: { name: `${TEST_PREFIX}workspace-A` },
  });
  workspaceAId = wsA.id;

  const wsB = await prisma.workspace.create({
    data: { name: `${TEST_PREFIX}workspace-B` },
  });
  workspaceBId = wsB.id;

  // 3. Establish owner memberships
  await prisma.workspaceMembership.create({
    data: {
      workspaceId: workspaceAId,
      userId: ownerUserId,
      role: WorkspaceRole.OWNER,
    },
  });
  await prisma.workspaceMembership.create({
    data: {
      workspaceId: workspaceBId,
      userId: ownerUserId,
      role: WorkspaceRole.OWNER,
    },
  });

  // 4. Create documents
  const docA1 = await prisma.document.create({
    data: {
      workspaceId: workspaceAId,
      name: `${TEST_PREFIX}doc-A1`,
      createdById: ownerUserId,
    },
  });
  docA1Id = docA1.id;

  const docA2 = await prisma.document.create({
    data: {
      workspaceId: workspaceAId,
      name: `${TEST_PREFIX}doc-A2`,
      createdById: ownerUserId,
    },
  });
  docA2Id = docA2.id;

  const docB1 = await prisma.document.create({
    data: {
      workspaceId: workspaceBId,
      name: `${TEST_PREFIX}doc-B1`,
      createdById: ownerUserId,
    },
  });
  docB1Id = docB1.id;
}, 30_000);

afterAll(async () => {
  // Cascade cleanup from top-level entities
  if (workspaceAId || workspaceBId) {
    await prisma.workspace.deleteMany({
      where: { id: { in: [workspaceAId, workspaceBId].filter(Boolean) } },
    });
  }
  if (ownerUserId || targetUserId || controlUserId) {
    await prisma.user.deleteMany({
      where: {
        id: { in: [ownerUserId, targetUserId, controlUserId].filter(Boolean) },
      },
    });
  }
}, 30_000);

describe("Membership Cleanup & Document Access — Real PostgreSQL Integration", { timeout: 30_000 }, () => {
  beforeEach(async () => {
    // Reset non-owner memberships, invitations, and overrides between tests
    await prisma.documentAccess.deleteMany({
      where: {
        userId: { in: [targetUserId, controlUserId] },
      },
    });
    await prisma.workspaceInvitation.deleteMany({
      where: {
        workspaceId: { in: [workspaceAId, workspaceBId].filter(Boolean) },
      },
    });
    await prisma.workspaceMembership.deleteMany({
      where: {
        userId: { in: [targetUserId, controlUserId] },
      },
    });
  });

  // =========================================================================
  // 1. Successful removal with multi-workspace & cross-member isolation
  // =========================================================================
  it("removes member and cleans up target-workspace overrides while preserving other workspaces and members", async () => {
    // Setup target membership in Workspace A & Workspace B
    await prisma.workspaceMembership.create({
      data: {
        workspaceId: workspaceAId,
        userId: targetUserId,
        role: WorkspaceRole.EDITOR,
      },
    });
    await prisma.workspaceMembership.create({
      data: {
        workspaceId: workspaceBId,
        userId: targetUserId,
        role: WorkspaceRole.EDITOR,
      },
    });

    // Setup control member in Workspace A
    await prisma.workspaceMembership.create({
      data: {
        workspaceId: workspaceAId,
        userId: controlUserId,
        role: WorkspaceRole.EDITOR,
      },
    });

    // Setup document access overrides
    // Target overrides in Workspace A
    await prisma.documentAccess.create({
      data: {
        documentId: docA1Id,
        userId: targetUserId,
        role: DocumentRole.COMMENTER,
      },
    });
    await prisma.documentAccess.create({
      data: {
        documentId: docA2Id,
        userId: targetUserId,
        role: DocumentRole.VIEWER,
      },
    });
    // Control override in Workspace A
    await prisma.documentAccess.create({
      data: {
        documentId: docA1Id,
        userId: controlUserId,
        role: DocumentRole.COMMENTER,
      },
    });
    // Target override in Workspace B
    await prisma.documentAccess.create({
      data: {
        documentId: docB1Id,
        userId: targetUserId,
        role: DocumentRole.COMMENTER,
      },
    });

    // Execute removal of target from Workspace A
    const result = await membershipService.removeMember(
      ownerUserId,
      workspaceAId,
      targetUserId,
    );
    expect(result).toEqual({ message: "Member removed successfully" });

    // Verify PostgreSQL state:
    // 1. Target membership in Workspace A is gone
    const targetMemA = await prisma.workspaceMembership.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: workspaceAId,
          userId: targetUserId,
        },
      },
    });
    expect(targetMemA).toBeNull();

    // 2. Target overrides in Workspace A are gone
    const targetOverridesA = await prisma.documentAccess.findMany({
      where: {
        userId: targetUserId,
        document: { workspaceId: workspaceAId },
      },
    });
    expect(targetOverridesA).toHaveLength(0);

    // 3. Control member override in Workspace A is preserved
    const controlOverride = await prisma.documentAccess.findUnique({
      where: {
        documentId_userId: {
          documentId: docA1Id,
          userId: controlUserId,
        },
      },
    });
    expect(controlOverride).not.toBeNull();
    expect(controlOverride?.role).toBe(DocumentRole.COMMENTER);

    // 4. Target override in Workspace B is preserved
    const targetOverrideB = await prisma.documentAccess.findUnique({
      where: {
        documentId_userId: {
          documentId: docB1Id,
          userId: targetUserId,
        },
      },
    });
    expect(targetOverrideB).not.toBeNull();
    expect(targetOverrideB?.role).toBe(DocumentRole.COMMENTER);

    // 5. Target membership in Workspace B is preserved
    const targetMemB = await prisma.workspaceMembership.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: workspaceBId,
          userId: targetUserId,
        },
      },
    });
    expect(targetMemB).not.toBeNull();

    // 6. Documents remain intact
    const docA1Check = await prisma.document.findUnique({ where: { id: docA1Id } });
    const docA2Check = await prisma.document.findUnique({ where: { id: docA2Id } });
    expect(docA1Check).not.toBeNull();
    expect(docA2Check).not.toBeNull();
  }, 30_000);

  // =========================================================================
  // 2. Successful voluntary departure
  // =========================================================================
  it("deletes membership and workspace-scoped document overrides when member voluntarily leaves", async () => {
    // Setup target membership in Workspace A
    await prisma.workspaceMembership.create({
      data: {
        workspaceId: workspaceAId,
        userId: targetUserId,
        role: WorkspaceRole.EDITOR,
      },
    });

    // Setup override for target on Doc A1
    await prisma.documentAccess.create({
      data: {
        documentId: docA1Id,
        userId: targetUserId,
        role: DocumentRole.VIEWER,
      },
    });

    const result = await membershipService.leaveWorkspace(
      targetUserId,
      workspaceAId,
    );
    expect(result).toEqual({ message: "Successfully left the workspace" });

    // Verify membership is deleted
    const targetMem = await prisma.workspaceMembership.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: workspaceAId,
          userId: targetUserId,
        },
      },
    });
    expect(targetMem).toBeNull();

    // Verify override is deleted
    const targetOverride = await prisma.documentAccess.findUnique({
      where: {
        documentId_userId: {
          documentId: docA1Id,
          userId: targetUserId,
        },
      },
    });
    expect(targetOverride).toBeNull();
  }, 30_000);

  // =========================================================================
  // 3. Real PostgreSQL Transaction Rollback (Post-Cleanup Failure)
  // =========================================================================
  it("rolls back the entire transaction when membership deletion fails after override cleanup", async () => {
    // Setup membership and override in Workspace A
    await prisma.workspaceMembership.create({
      data: {
        workspaceId: workspaceAId,
        userId: targetUserId,
        role: WorkspaceRole.EDITOR,
      },
    });

    await prisma.documentAccess.create({
      data: {
        documentId: docA1Id,
        userId: targetUserId,
        role: DocumentRole.COMMENTER,
      },
    });

    // Spy on membershipRepository.deleteMembership to throw AFTER real deleteByUserAndWorkspace() executes
    const deleteMembershipSpy = vi
      .spyOn(membershipRepository, "deleteMembership")
      .mockRejectedValueOnce(
        new Error("Injected deterministic database failure during membership deletion"),
      );

    try {
      await expect(
        membershipService.removeMember(ownerUserId, workspaceAId, targetUserId),
      ).rejects.toThrow(
        "Injected deterministic database failure during membership deletion",
      );

      // Verify PostgreSQL transaction rollback:
      // 1. Membership record MUST still exist in PostgreSQL with original role
      const targetMem = await prisma.workspaceMembership.findUnique({
        where: {
          workspaceId_userId: {
            workspaceId: workspaceAId,
            userId: targetUserId,
          },
        },
      });
      expect(targetMem).not.toBeNull();
      expect(targetMem?.role).toBe(WorkspaceRole.EDITOR);

      // 2. DocumentAccess record MUST still exist in PostgreSQL with original role
      const targetOverride = await prisma.documentAccess.findUnique({
        where: {
          documentId_userId: {
            documentId: docA1Id,
            userId: targetUserId,
          },
        },
      });
      expect(targetOverride).not.toBeNull();
      expect(targetOverride?.role).toBe(DocumentRole.COMMENTER);
    } finally {
      deleteMembershipSpy.mockRestore();
    }
  }, 30_000);

  // =========================================================================
  // 4. Rejoining via Invitation: Old Overrides Do NOT Reactivate (Self-Contained)
  // =========================================================================
  it("ensures rejoining via fresh invitation creates a clean membership without resurrecting old overrides", async () => {
    // 1. Create target user's membership in Workspace A
    await prisma.workspaceMembership.create({
      data: {
        workspaceId: workspaceAId,
        userId: targetUserId,
        role: WorkspaceRole.EDITOR,
      },
    });

    // 2. Create document-access overrides for that user in Workspace A
    await prisma.documentAccess.create({
      data: {
        documentId: docA1Id,
        userId: targetUserId,
        role: DocumentRole.COMMENTER,
      },
    });
    await prisma.documentAccess.create({
      data: {
        documentId: docA2Id,
        userId: targetUserId,
        role: DocumentRole.VIEWER,
      },
    });

    // 3. Remove the user through membershipService.removeMember()
    const removeResult = await membershipService.removeMember(
      ownerUserId,
      workspaceAId,
      targetUserId,
    );
    expect(removeResult).toEqual({ message: "Member removed successfully" });

    // 4. Assert the membership and Workspace A overrides are deleted
    const removedMem = await prisma.workspaceMembership.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: workspaceAId,
          userId: targetUserId,
        },
      },
    });
    expect(removedMem).toBeNull();

    const removedOverrides = await prisma.documentAccess.findMany({
      where: {
        userId: targetUserId,
        document: { workspaceId: workspaceAId },
      },
    });
    expect(removedOverrides).toHaveLength(0);

    // 5. Create a fresh invitation through workspaceInvitationService.createInvitation()
    const invitation = await workspaceInvitationService.createInvitation(
      ownerUserId,
      {
        workspaceId: workspaceAId,
        email: TARGET_EMAIL,
        role: WorkspaceRole.VIEWER,
      },
    );
    expect(invitation.status).toBe(WorkspaceInvitationStatus.PENDING);

    // 6. Accept it through workspaceInvitationService.respondToInvitation()
    const accepted = await workspaceInvitationService.respondToInvitation(
      targetUserId,
      invitation.id,
      {
        status: WorkspaceInvitationStatus.ACCEPTED,
      },
    );
    expect(accepted.status).toBe(WorkspaceInvitationStatus.ACCEPTED);

    // 7. Assert the new membership has the invited role
    const newMem = await prisma.workspaceMembership.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: workspaceAId,
          userId: targetUserId,
        },
      },
    });
    expect(newMem).not.toBeNull();
    expect(newMem?.role).toBe(WorkspaceRole.VIEWER);

    // 8. Assert the old overrides have not returned
    const currentOverrides = await prisma.documentAccess.findMany({
      where: {
        userId: targetUserId,
        document: { workspaceId: workspaceAId },
      },
    });
    expect(currentOverrides).toHaveLength(0);

    // 9. Verify effective permissions using documentAccessService.resolveDocumentAccess() and confirm isOverridden is false
    const accessDoc1 = await documentAccessService.resolveDocumentAccess(
      workspaceAId,
      docA1Id,
      targetUserId,
    );
    expect(accessDoc1.effectiveAccess).toBe("VIEWER");
    expect(accessDoc1.isOverridden).toBe(false);
    expect(accessDoc1.canRead).toBe(true);
    expect(accessDoc1.canComment).toBe(false);
    expect(accessDoc1.canEdit).toBe(false);
    expect(accessDoc1.canManageAccess).toBe(false);

    const accessDoc2 = await documentAccessService.resolveDocumentAccess(
      workspaceAId,
      docA2Id,
      targetUserId,
    );
    expect(accessDoc2.effectiveAccess).toBe("VIEWER");
    expect(accessDoc2.isOverridden).toBe(false);
    expect(accessDoc2.canRead).toBe(true);
    expect(accessDoc2.canComment).toBe(false);
    expect(accessDoc2.canEdit).toBe(false);
    expect(accessDoc2.canManageAccess).toBe(false);
  }, 30_000);
});

