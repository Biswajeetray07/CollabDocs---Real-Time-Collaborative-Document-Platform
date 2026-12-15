import { describe, it, expect, vi, beforeEach } from "vitest";
import { NotificationRepository, type NotificationRecordWithActor } from "./notification.repository.js";
import { toNotificationDTO } from "./notification.dto.js";
import { NotificationEventType, WorkspaceRole } from "../../generated/prisma/client.js";
import type { Prisma } from "../../generated/prisma/client.js";
import type { CreateNotificationInput } from "./notification.types.js";

// RT-02: createNotification returns the record with the actor joined, so the caller can push
// toNotificationDTO(record) over Socket.IO after its transaction commits.
describe("NotificationRepository.createNotification()", () => {
  const RECIPIENT_ID = "00000000-0000-4000-8000-000000000001";
  const ACTOR_ID = "00000000-0000-4000-8000-000000000002";
  const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";

  const input: CreateNotificationInput = {
    eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
    recipientId: RECIPIENT_ID,
    actorId: ACTOR_ID,
    workspaceId: WORKSPACE_ID,
    data: {
      workspaceName: "Engineering",
      role: WorkspaceRole.EDITOR,
      previousRole: WorkspaceRole.VIEWER,
    },
  };

  const createdRecord: NotificationRecordWithActor = {
    id: "00000000-0000-4000-8000-000000000099",
    eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
    recipientId: RECIPIENT_ID,
    actorId: ACTOR_ID,
    workspaceId: WORKSPACE_ID,
    documentId: null,
    data: {
      workspaceName: "Engineering",
      role: WorkspaceRole.EDITOR,
      previousRole: WorkspaceRole.VIEWER,
    },
    readAt: null,
    createdAt: new Date("2026-11-11T10:00:00.000Z"),
    actor: { id: ACTOR_ID, name: "Alice Owner" },
  };

  let repository: NotificationRepository;
  let tx: { notification: { create: ReturnType<typeof vi.fn> } };

  beforeEach(() => {
    vi.resetAllMocks();
    tx = { notification: { create: vi.fn().mockResolvedValue(createdRecord) } };
    repository = new NotificationRepository();
  });

  it("creates the row on the supplied transaction client and includes the actor with the safe { id, name } selection", async () => {
    await repository.createNotification(tx as unknown as Prisma.TransactionClient, input);

    expect(tx.notification.create).toHaveBeenCalledTimes(1);
    expect(tx.notification.create).toHaveBeenCalledWith({
      data: {
        eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
        recipientId: RECIPIENT_ID,
        actorId: ACTOR_ID,
        workspaceId: WORKSPACE_ID,
        documentId: null,
        data: input.data,
      },
      include: {
        actor: {
          select: { id: true, name: true },
        },
      },
    });
  });

  it("never selects the actor's email", async () => {
    await repository.createNotification(tx as unknown as Prisma.TransactionClient, input);

    const args = tx.notification.create.mock.calls[0]![0];
    expect(args.include.actor.select).not.toHaveProperty("email");
  });

  it("returns the created record, which carries everything toNotificationDTO needs", async () => {
    const result = await repository.createNotification(
      tx as unknown as Prisma.TransactionClient,
      input,
    );

    expect(result).toBe(createdRecord);
    expect(toNotificationDTO(result)).toMatchObject({
      id: createdRecord.id,
      eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
      actor: { id: ACTOR_ID, name: "Alice Owner" },
      resources: { workspaceId: WORKSPACE_ID, workspaceName: "Engineering" },
      metadata: { role: WorkspaceRole.EDITOR, previousRole: WorkspaceRole.VIEWER },
    });
  });

  it("propagates database errors so the caller's transaction rolls back", async () => {
    const dbError = new Error("FK violation");
    tx.notification.create.mockRejectedValueOnce(dbError);

    await expect(
      repository.createNotification(tx as unknown as Prisma.TransactionClient, input),
    ).rejects.toBe(dbError);
  });
});
