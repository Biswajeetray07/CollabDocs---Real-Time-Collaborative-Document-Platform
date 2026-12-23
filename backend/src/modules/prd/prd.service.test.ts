import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
} from "../../errors/app.error.js";
import { documentAccessService } from "../document-access/document-access.service.js";
import { documentContentRepository } from "../document-content/document-content.repository.js";
import { documentVersionRepository } from "../document-versions/document-version.repository.js";
import { documentRepository } from "../documents/document.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { notificationService } from "../notifications/notification.service.js";
import { prdRepository } from "./prd.repository.js";
import { PrdService } from "./prd.service.js";
import { updatePrdSchema } from "./prd.validator.js";

// The rules of PRD approval (who may do what, "edited since", who is told). No database.

vi.mock("../../lib/prisma.js", () => {
  const client = { $transaction: vi.fn(async (run: (tx: unknown) => unknown) => run({})) };
  return { prisma: client, default: client };
});
vi.mock("../document-access/document-access.service.js", () => ({
  documentAccessService: { resolveDocumentAccess: vi.fn() },
}));
vi.mock("../documents/document.repository.js", () => ({
  documentRepository: { findById: vi.fn(), lockForContentWrite: vi.fn(async () => true) },
}));
vi.mock("../document-content/document-content.repository.js", () => ({
  documentContentRepository: { findByDocumentId: vi.fn() },
}));
vi.mock("../document-versions/document-version.repository.js", () => ({
  documentVersionRepository: { createVersion: vi.fn(), findByVersionNumber: vi.fn() },
}));
vi.mock("../memberships/membership.repository.js", () => ({
  membershipRepository: { findMembership: vi.fn() },
}));
vi.mock("../notifications/notification.service.js", () => ({
  notificationService: { createNotifications: vi.fn(async () => []) },
}));
vi.mock("../notifications/notification.socket-emitter.js", () => ({
  notificationSocketEmitter: { emitNotificationsCreated: vi.fn() },
}));
vi.mock("./prd.repository.js", () => ({
  prdRepository: {
    find: vi.fn(),
    save: vi.fn(),
    findContentRevision: vi.fn(),
    confirmApprovedRevision: vi.fn(),
    findApproverIds: vi.fn(),
    findNames: vi.fn(async () => ({ documentTitle: "Checkout", workspaceName: "Team" })),
  },
}));

const service = new PrdService();

const WORKSPACE = "w1";
const DOC = "d1";
const CREATOR = "creator";
const EDITOR = "editor";
const ADMIN = "admin";
const APPROVED_TEXT = { type: "doc", content: [{ type: "paragraph" }] };
const OTHER_TEXT = { type: "doc", content: [{ type: "heading" }] };

const draft = {
  documentId: DOC,
  ownerId: CREATOR as string | null,
  targetDate: null as Date | null,
  reviewRequestedAt: null as Date | null,
  reviewRequestedById: null as string | null,
  reviewRequestedBy: null,
  approvedAt: null as Date | null,
  approvedById: null as string | null,
  approvedBy: null,
  approvedVersionNumber: null as number | null,
  approvedRevision: null as number | null,
  updatedAt: new Date(),
};
const approved = {
  ...draft,
  approvedAt: new Date("2026-12-20T10:00:00.000Z"),
  approvedById: ADMIN,
  approvedVersionNumber: 4,
  approvedRevision: 10,
};

function as(role: "admin" | "editor" | "viewer") {
  vi.mocked(documentAccessService.resolveDocumentAccess).mockResolvedValue({
    canRead: true,
    canEdit: role !== "viewer",
    canManageAccess: role === "admin",
  } as never);
}

/** The stored details, and the text now compared with the approved one. */
function stored(record: typeof draft | null, text: unknown = APPROVED_TEXT, revision = 10) {
  vi.mocked(prdRepository.find).mockResolvedValue(record);
  vi.mocked(prdRepository.findContentRevision).mockResolvedValue(revision);
  vi.mocked(documentContentRepository.findByDocumentId).mockResolvedValue({
    content: text,
    revision,
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(documentRepository.findById).mockResolvedValue({
    id: DOC,
    workspaceId: WORKSPACE,
    type: "PRD",
    createdById: CREATOR,
  } as never);
  vi.mocked(prdRepository.save).mockImplementation(
    async (_document, changes) => ({ ...draft, ...changes }) as never,
  );
  vi.mocked(prdRepository.findApproverIds).mockResolvedValue([ADMIN, "owner"]);
  vi.mocked(membershipRepository.findMembership).mockImplementation(
    async (_workspaceId, userId) =>
      ({ userId, user: { id: userId, name: userId, email: `${userId}@example.com` } }) as never,
  );
  vi.mocked(documentVersionRepository.findByVersionNumber).mockResolvedValue({
    content: APPROVED_TEXT,
  } as never);
  vi.mocked(documentVersionRepository.createVersion).mockResolvedValue({
    status: "SUCCESS",
    data: { versionNumber: 5 },
  } as never);
  stored(null);
});

/** Who the last notification went to, and which event it was. */
function notified() {
  return vi
    .mocked(notificationService.createNotifications)
    .mock.calls.flatMap(([, inputs]) => inputs.map((input) => [input.eventType, input.recipientId]));
}

describe("reading", () => {
  it("a PRD nothing was set on is a draft owned by its creator", async () => {
    as("viewer");
    expect(await service.getDetails(WORKSPACE, DOC, "viewer")).toEqual({
      owner: { id: CREATOR, name: CREATOR, email: "creator@example.com" },
      targetDate: null,
      reviewRequest: null,
      approval: null,
    });
  });

  it("refuses documents of another type", async () => {
    as("admin");
    vi.mocked(documentRepository.findById).mockResolvedValue({ id: DOC, type: "ROADMAP" } as never);
    await expect(service.getDetails(WORKSPACE, DOC, ADMIN)).rejects.toBeInstanceOf(BadRequestError);
  });

  it.each([
    ["nothing was written since", APPROVED_TEXT, 10, false],
    ["the text changed", OTHER_TEXT, 11, true],
    ["a change was undone", APPROVED_TEXT, 12, false],
  ])("editedSince when %s", async (_case, text, revision, editedSince) => {
    as("viewer");
    stored(approved, text, revision);
    const details = await service.getDetails(WORKSPACE, DOC, "viewer");
    expect(details.approval).toMatchObject({ versionNumber: 4, editedSince });
  });

  it.each([
    ["marking a requirement done is not an edit", { status: "DONE" }, false],
    ["changing its priority is one", { priority: "COULD" }, true],
  ])("%s", async (_case, change, editedSince) => {
    const text = (attrs: object) => ({
      type: "doc",
      content: [
        {
          type: "requirementList",
          content: [
            {
              type: "requirement",
              attrs: { number: 1, priority: "MUST", status: "TODO", ...attrs },
              content: [{ type: "paragraph", content: [{ type: "text", text: "Log in" }] }],
            },
          ],
        },
      ],
    });
    as("viewer");
    vi.mocked(documentVersionRepository.findByVersionNumber).mockResolvedValue({
      content: text({}),
    } as never);
    stored(approved, text(change), 11);

    const details = await service.getDetails(WORKSPACE, DOC, "viewer");
    expect(details.approval).toMatchObject({ editedSince });
    // Text that still counts as approved is remembered, so it isn't compared on every read.
    expect(vi.mocked(prdRepository.confirmApprovedRevision).mock.calls.map(([, r]) => r)).toEqual(
      editedSince ? [] : [11],
    );
  });
});

describe("approving", () => {
  it.each(["editor", "viewer"] as const)("a %s can neither approve nor remove it", async (role) => {
    as(role);
    stored(approved);
    await expect(service.approve(WORKSPACE, DOC, EDITOR)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.removeApproval(WORKSPACE, DOC, EDITOR)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(documentVersionRepository.createVersion).not.toHaveBeenCalled();
    expect(prdRepository.save).not.toHaveBeenCalled();
  });

  it("an admin approves: the text is kept as a named version and the owner is told", async () => {
    as("admin");
    const details = await service.approve(WORKSPACE, DOC, ADMIN);

    expect(documentVersionRepository.createVersion).toHaveBeenCalledWith(DOC, APPROVED_TEXT, ADMIN, {
      kind: "MANUAL",
      name: "Approved",
    });
    expect(details.approval).toMatchObject({ versionNumber: 5, editedSince: false });
    expect(details.reviewRequest).toBeNull();
    expect(notified()).toEqual([["PRD_APPROVED", CREATOR]]);
  });

  it("does not notify an owner who approves it themselves", async () => {
    as("admin");
    await service.approve(WORKSPACE, DOC, CREATOR);
    expect(notified()).toEqual([]);
  });

  it("approving again without changes saves nothing", async () => {
    as("admin");
    stored(approved);
    await service.approve(WORKSPACE, DOC, ADMIN);
    expect(documentVersionRepository.createVersion).not.toHaveBeenCalled();
    expect(prdRepository.save).not.toHaveBeenCalled();
  });

  it("is refused, and nothing is approved, when no more versions can be kept", async () => {
    as("admin");
    vi.mocked(documentVersionRepository.createVersion).mockResolvedValue({
      status: "LIMIT_REACHED",
    });
    await expect(service.approve(WORKSPACE, DOC, ADMIN)).rejects.toBeInstanceOf(ConflictError);
    expect(prdRepository.save).not.toHaveBeenCalled();
  });

  it("an admin removes an approval", async () => {
    as("admin");
    stored(approved);
    expect((await service.removeApproval(WORKSPACE, DOC, ADMIN)).approval).toBeNull();
  });
});

describe("asking for a review", () => {
  it("tells the owners and admins, except the person asking", async () => {
    as("admin");
    const details = await service.requestReview(WORKSPACE, DOC, ADMIN);
    expect(details.reviewRequest).not.toBeNull();
    expect(notified()).toEqual([["PRD_REVIEW_REQUESTED", "owner"]]);
  });

  it("asking twice tells nobody again", async () => {
    as("editor");
    stored({ ...draft, reviewRequestedAt: new Date(), reviewRequestedById: EDITOR });
    await service.requestReview(WORKSPACE, DOC, EDITOR);
    expect(prdRepository.save).not.toHaveBeenCalled();
    expect(notified()).toEqual([]);
  });

  it("is refused for an approved PRD that has not changed, allowed once it was edited", async () => {
    as("editor");
    stored(approved);
    await expect(service.requestReview(WORKSPACE, DOC, EDITOR)).rejects.toBeInstanceOf(
      ConflictError,
    );

    stored(approved, OTHER_TEXT, 11);
    await service.requestReview(WORKSPACE, DOC, EDITOR);
    expect(notified()).toHaveLength(2);
  });

  it("is refused for viewers", async () => {
    as("viewer");
    await expect(service.requestReview(WORKSPACE, DOC, "viewer")).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe("owner and target date", () => {
  it("changes only what was sent", async () => {
    as("editor");
    const details = await service.updateDetails(WORKSPACE, DOC, EDITOR, {
      targetDate: "2027-01-31",
    });
    expect(details.targetDate).toBe("2027-01-31");
    expect(vi.mocked(prdRepository.save).mock.calls[0][1]).toEqual({
      targetDate: new Date("2027-01-31T00:00:00.000Z"),
    });
  });

  it("refuses an owner from outside the workspace", async () => {
    as("editor");
    vi.mocked(membershipRepository.findMembership).mockResolvedValue(null);
    await expect(
      service.updateDetails(WORKSPACE, DOC, EDITOR, { ownerId: "stranger" }),
    ).rejects.toBeInstanceOf(BadRequestError);
    expect(prdRepository.save).not.toHaveBeenCalled();
  });

  it("is refused for viewers", async () => {
    as("viewer");
    await expect(
      service.updateDetails(WORKSPACE, DOC, "viewer", { targetDate: null }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("accepts real dates and null, and nothing about the approval", () => {
    const accepts = (input: unknown) => updatePrdSchema.safeParse(input).success;
    expect(accepts({ targetDate: "2027-01-31" })).toBe(true);
    expect(accepts({ targetDate: null })).toBe(true);
    expect(accepts({ targetDate: "2027-02-31" })).toBe(false);
    expect(accepts({})).toBe(false);
    expect(accepts({ approvedAt: "2027-01-31" })).toBe(false);
  });
});
