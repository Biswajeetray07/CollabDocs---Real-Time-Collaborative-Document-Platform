import { describe, it, expect } from "vitest";
import {
  WorkspaceRole,
  WorkspaceInvitationStatus,
} from "../../generated/prisma/client.js";
import {
  createWorkspaceInvitationSchema,
  invitationIdParamSchema,
  listReceivedInvitationsQuerySchema,
  listSentInvitationsQuerySchema,
  respondToInvitationSchema,
} from "./workspace-invitation.validator.js";
import {
  toWorkspaceInvitationDTO,
  toWorkspaceInvitationListDTO,
  type RawWorkspaceInvitationRecord,
} from "./workspace-invitation.dto.js";

const VALID_UUID_1 = "11111111-1111-4111-8111-111111111111";
const VALID_UUID_2 = "22222222-2222-4222-8222-222222222222";
const VALID_UUID_3 = "33333333-3333-4333-8333-333333333333";

describe("Workspace Invitation Validators", () => {
  describe("createWorkspaceInvitationSchema", () => {
    it("validates and normalizes email with trimming and lowercase", () => {
      const parsed = createWorkspaceInvitationSchema.parse({
        workspaceId: VALID_UUID_1,
        email: "  TeSt.User@ExAmPlE.COM  ",
        role: WorkspaceRole.EDITOR,
      });

      expect(parsed.email).toBe("test.user@example.com");
      expect(parsed.role).toBe(WorkspaceRole.EDITOR);
      expect(parsed.workspaceId).toBe(VALID_UUID_1);
    });

    it("accepts VIEWER role", () => {
      const parsed = createWorkspaceInvitationSchema.parse({
        workspaceId: VALID_UUID_1,
        email: "viewer@example.com",
        role: WorkspaceRole.VIEWER,
      });
      expect(parsed.role).toBe(WorkspaceRole.VIEWER);
    });

    it("rejects OWNER or ADMIN roles", () => {
      expect(() =>
        createWorkspaceInvitationSchema.parse({
          workspaceId: VALID_UUID_1,
          email: "user@example.com",
          role: WorkspaceRole.ADMIN,
        }),
      ).toThrow();

      expect(() =>
        createWorkspaceInvitationSchema.parse({
          workspaceId: VALID_UUID_1,
          email: "user@example.com",
          role: WorkspaceRole.OWNER,
        }),
      ).toThrow();
    });

    it("rejects invalid workspaceId or invalid email", () => {
      expect(() =>
        createWorkspaceInvitationSchema.parse({
          workspaceId: "not-a-uuid",
          email: "user@example.com",
          role: WorkspaceRole.EDITOR,
        }),
      ).toThrow();

      expect(() =>
        createWorkspaceInvitationSchema.parse({
          workspaceId: VALID_UUID_1,
          email: "not-an-email",
          role: WorkspaceRole.EDITOR,
        }),
      ).toThrow();
    });
  });

  describe("invitationIdParamSchema", () => {
    it("validates valid UUID for invitationId", () => {
      const parsed = invitationIdParamSchema.parse({
        invitationId: VALID_UUID_1,
      });
      expect(parsed.invitationId).toBe(VALID_UUID_1);
    });

    it("rejects non-UUID invitationId", () => {
      expect(() =>
        invitationIdParamSchema.parse({
          invitationId: "invalid-id",
        }),
      ).toThrow();
    });
  });

  describe("listReceivedInvitationsQuerySchema", () => {
    it("applies default pagination values (limit 20, offset 0)", () => {
      const parsed = listReceivedInvitationsQuerySchema.parse({});
      expect(parsed.limit).toBe(20);
      expect(parsed.offset).toBe(0);
      expect(parsed.status).toBeUndefined();
    });

    it("coerces and validates custom pagination and status filter", () => {
      const parsed = listReceivedInvitationsQuerySchema.parse({
        limit: "15",
        offset: "30",
        status: WorkspaceInvitationStatus.PENDING,
      });
      expect(parsed.limit).toBe(15);
      expect(parsed.offset).toBe(30);
      expect(parsed.status).toBe(WorkspaceInvitationStatus.PENDING);
    });

    it("rejects invalid limit or offset", () => {
      expect(() =>
        listReceivedInvitationsQuerySchema.parse({ limit: 0 }),
      ).toThrow();
      expect(() =>
        listReceivedInvitationsQuerySchema.parse({ limit: 101 }),
      ).toThrow();
      expect(() =>
        listReceivedInvitationsQuerySchema.parse({ offset: -1 }),
      ).toThrow();
    });
  });

  describe("listSentInvitationsQuerySchema", () => {
    it("requires workspaceId as a valid UUID and defaults pagination", () => {
      const parsed = listSentInvitationsQuerySchema.parse({
        workspaceId: VALID_UUID_1,
      });
      expect(parsed.workspaceId).toBe(VALID_UUID_1);
      expect(parsed.limit).toBe(20);
      expect(parsed.offset).toBe(0);
    });

    it("rejects missing or invalid workspaceId", () => {
      expect(() => listSentInvitationsQuerySchema.parse({})).toThrow();
      expect(() =>
        listSentInvitationsQuerySchema.parse({ workspaceId: "invalid" }),
      ).toThrow();
    });
  });

  describe("respondToInvitationSchema", () => {
    it("accepts ACCEPTED and DECLINED", () => {
      expect(
        respondToInvitationSchema.parse({
          status: WorkspaceInvitationStatus.ACCEPTED,
        }),
      ).toEqual({ status: "ACCEPTED" });

      expect(
        respondToInvitationSchema.parse({
          status: WorkspaceInvitationStatus.DECLINED,
        }),
      ).toEqual({ status: "DECLINED" });
    });

    it("rejects other statuses (PENDING, CANCELLED, EXPIRED)", () => {
      expect(() =>
        respondToInvitationSchema.parse({
          status: WorkspaceInvitationStatus.PENDING,
        }),
      ).toThrow();

      expect(() =>
        respondToInvitationSchema.parse({
          status: WorkspaceInvitationStatus.CANCELLED,
        }),
      ).toThrow();
    });
  });
});

describe("Workspace Invitation DTO Mappers", () => {
  const sampleRecord: RawWorkspaceInvitationRecord = {
    id: VALID_UUID_1,
    workspaceId: VALID_UUID_2,
    inviterId: VALID_UUID_3,
    inviteeId: "44444444-4444-4444-8444-444444444444",
    inviteeEmail: "bob@example.com",
    role: WorkspaceRole.EDITOR,
    status: WorkspaceInvitationStatus.PENDING,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    createdAt: new Date("2026-10-27T18:00:00.000Z"),
    updatedAt: new Date("2026-10-27T18:00:00.000Z"),
    workspace: {
      id: VALID_UUID_2,
      name: "Engineering Workspace",
    },
    inviter: {
      id: VALID_UUID_3,
      name: "Alice Owner",
      email: "alice@example.com",
    },
  };

  it("maps raw database invitation record to safe public DTO", () => {
    const dto = toWorkspaceInvitationDTO(sampleRecord);

    expect(dto).toEqual({
      id: VALID_UUID_1,
      workspaceId: VALID_UUID_2,
      workspaceName: "Engineering Workspace",
      inviter: {
        id: VALID_UUID_3,
        name: "Alice Owner",
        email: "alice@example.com",
      },
      invitee: {
        email: "bob@example.com",
      },
      role: WorkspaceRole.EDITOR,
      status: WorkspaceInvitationStatus.PENDING,
      expiresAt: sampleRecord.expiresAt,
      createdAt: sampleRecord.createdAt,
    });
  });

  it("exposes only the invited email, never the linked account id or name", () => {
    const registered = toWorkspaceInvitationDTO(sampleRecord);
    const unregistered = toWorkspaceInvitationDTO({ ...sampleRecord, inviteeId: null });

    expect(registered.invitee).toEqual({ email: "bob@example.com" });
    expect(unregistered).toEqual(registered);
    expect(JSON.stringify(registered)).not.toContain("44444444-4444-4444-8444-444444444444");
  });

  it("maps array of invitation records", () => {
    const dtoArray = toWorkspaceInvitationListDTO([sampleRecord]);
    expect(dtoArray).toHaveLength(1);
    expect(dtoArray[0].id).toBe(VALID_UUID_1);
  });
});
