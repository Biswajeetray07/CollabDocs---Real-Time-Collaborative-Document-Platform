import { describe, it, expect, vi } from "vitest";
import {
  collaborationHooks,
  registerCollaborationHooks,
  type CollaborationHooks,
} from "./collab.hooks.js";

function makeTarget() {
  return {
    documentsDeleted: vi.fn<CollaborationHooks["documentsDeleted"]>(),
    workspaceDeleted: vi.fn<CollaborationHooks["workspaceDeleted"]>(),
    membershipRevoked: vi.fn<CollaborationHooks["membershipRevoked"]>(),
    memberAccessChanged: vi.fn<CollaborationHooks["memberAccessChanged"]>(),
    documentContentReset: vi.fn<CollaborationHooks["documentContentReset"]>(),
    commentChanged: vi.fn<CollaborationHooks["commentChanged"]>(),
    prdChanged: vi.fn<CollaborationHooks["prdChanged"]>(),
    blogChanged: vi.fn<CollaborationHooks["blogChanged"]>(),
    paperChanged: vi.fn<CollaborationHooks["paperChanged"]>(),
    resumeChanged: vi.fn<CollaborationHooks["resumeChanged"]>(),
    flushDocument: vi.fn<CollaborationHooks["flushDocument"]>(async () => {}),
  };
}

describe("collaborationHooks", () => {
  it("is a no-op while no target is registered", () => {
    expect(() => {
      collaborationHooks.documentsDeleted(["d1"]);
      collaborationHooks.workspaceDeleted("w1");
      collaborationHooks.membershipRevoked("w1", "u1");
      collaborationHooks.memberAccessChanged("w1", "u1");
      collaborationHooks.documentContentReset("d1");
      collaborationHooks.commentChanged("d1", { type: "deleted", commentId: "c1" });
      collaborationHooks.prdChanged("d1");
      collaborationHooks.blogChanged("d1");
      collaborationHooks.paperChanged("d1");
      collaborationHooks.resumeChanged("d1");
    }).not.toThrow();
  });

  it("flushDocument resolves without a target, and never rejects even if the target does", async () => {
    await expect(collaborationHooks.flushDocument("d1")).resolves.toBeUndefined();

    const target = makeTarget();
    target.flushDocument.mockRejectedValue(new Error("db down"));
    const unregister = registerCollaborationHooks(target);
    await expect(collaborationHooks.flushDocument("d1")).resolves.toBeUndefined();
    expect(target.flushDocument).toHaveBeenCalledWith("d1");
    unregister();
  });

  it("forwards every hook to the registered target with its arguments, bound to it", async () => {
    class Target {
      calls: string[] = [];
      documentsDeleted(ids: readonly string[]) {
        this.calls.push(`deleted:${ids.join(",")}`);
      }
      workspaceDeleted(id: string) {
        this.calls.push(`workspace:${id}`);
      }
      membershipRevoked(workspaceId: string, userId: string) {
        this.calls.push(`revoked:${workspaceId}:${userId}`);
      }
      memberAccessChanged(workspaceId: string, userId: string) {
        this.calls.push(`access:${workspaceId}:${userId}`);
      }
      documentContentReset(id: string) {
        this.calls.push(`reset:${id}`);
      }
      commentChanged(documentId: string, event: { type: string }) {
        this.calls.push(`comment:${documentId}:${event.type}`);
      }
      prdChanged(documentId: string) {
        this.calls.push(`prd:${documentId}`);
      }
      blogChanged(documentId: string) {
        this.calls.push(`blog:${documentId}`);
      }
      paperChanged(documentId: string) {
        this.calls.push(`paper:${documentId}`);
      }
      resumeChanged(documentId: string) {
        this.calls.push(`resume:${documentId}`);
      }
      async flushDocument(documentId: string) {
        this.calls.push(`flush:${documentId}`);
      }
    }
    const target = new Target();
    const unregister = registerCollaborationHooks(target);

    collaborationHooks.documentsDeleted(["d1", "d2"]);
    collaborationHooks.workspaceDeleted("w1");
    collaborationHooks.membershipRevoked("w1", "u1");
    collaborationHooks.memberAccessChanged("w1", "u2");
    collaborationHooks.documentContentReset("d3");
    collaborationHooks.commentChanged("d4", { type: "created", comment: { id: "c1" } });
    collaborationHooks.prdChanged("d6");
    collaborationHooks.blogChanged("d7");
    collaborationHooks.paperChanged("d8");
    collaborationHooks.resumeChanged("d9");
    await collaborationHooks.flushDocument("d5");
    unregister();

    expect(target.calls).toEqual([
      "deleted:d1,d2",
      "workspace:w1",
      "revoked:w1:u1",
      "access:w1:u2",
      "reset:d3",
      "comment:d4:created",
      "prd:d6",
      "blog:d7",
      "paper:d8",
      "resume:d9",
      "flush:d5",
    ]);
  });

  it("never throws to the calling service, even if the target does", () => {
    const target = makeTarget();
    target.documentsDeleted.mockImplementation(() => {
      throw new Error("boom");
    });
    const unregister = registerCollaborationHooks(target);

    expect(() => collaborationHooks.documentsDeleted(["d1"])).not.toThrow();
    unregister();
  });

  it("unregistering only removes the target it installed", () => {
    const first = makeTarget();
    const second = makeTarget();
    const unregisterFirst = registerCollaborationHooks(first);
    const unregisterSecond = registerCollaborationHooks(second);

    unregisterFirst(); // stale: second stays installed
    collaborationHooks.workspaceDeleted("w1");
    expect(second.workspaceDeleted).toHaveBeenCalledWith("w1");

    unregisterSecond();
    collaborationHooks.workspaceDeleted("w2");
    expect(second.workspaceDeleted).toHaveBeenCalledTimes(1);
    expect(first.workspaceDeleted).not.toHaveBeenCalled();
  });
});
