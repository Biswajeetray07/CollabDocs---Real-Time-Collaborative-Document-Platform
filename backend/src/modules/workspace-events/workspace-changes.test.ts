import { describe, it, expect, vi, afterEach } from "vitest";
import {
  registerWorkspaceChangeNotifier,
  scopesForActivity,
  workspaceChanges,
  type WorkspaceChangeNotifier,
} from "./workspace-changes.js";
import { logger } from "../../lib/logger.js";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";

/** Lets a rejected delivery's .catch() run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let unregister: (() => void) | null = null;

function install(notify: WorkspaceChangeNotifier["notify"]) {
  const notifier = { notify: vi.fn(notify) };
  unregister = registerWorkspaceChangeNotifier(notifier);
  return notifier;
}

afterEach(() => {
  unregister?.();
  unregister = null;
  vi.restoreAllMocks();
});

describe("scopesForActivity", () => {
  it.each([
    "DOCUMENT_CREATED",
    "DOCUMENT_RENAMED",
    "DOCUMENT_MOVED",
    "DOCUMENT_DELETED",
    "FOLDER_CREATED",
    "FOLDER_RENAMED",
    "FOLDER_MOVED",
    "FOLDER_DELETED",
  ] as const)("%s changes the folder/document tree", (type) => {
    expect(scopesForActivity(type)).toEqual(["tree"]);
  });

  it.each([
    "MEMBER_JOINED",
    "MEMBER_REMOVED",
    "MEMBER_LEFT",
    "MEMBER_ROLE_CHANGED",
    "OWNERSHIP_TRANSFERRED",
  ] as const)("%s changes the members and the workspace details", (type) => {
    expect(scopesForActivity(type)).toEqual(["members", "workspace"]);
  });

  it.each(["VERSION_SAVED", "VERSION_RESTORED", "VERSION_DELETED", "COMMENT_ADDED"] as const)(
    "%s changes no list",
    (type) => {
      expect(scopesForActivity(type)).toEqual([]);
    },
  );
});

describe("workspaceChanges.notify", () => {
  it("does nothing while no notifier is installed (unit tests, before startup)", () => {
    expect(() => workspaceChanges.notify(WORKSPACE_ID, ["tree"])).not.toThrow();
  });

  it("hands the workspace and scopes to the installed notifier", () => {
    const notifier = install(async () => {});

    workspaceChanges.notify(WORKSPACE_ID, ["members", "workspace"]);

    expect(notifier.notify).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      scopes: ["members", "workspace"],
    });
  });

  it("sends nothing when no scope changed", () => {
    const notifier = install(async () => {});

    workspaceChanges.notify(WORKSPACE_ID, []);

    expect(notifier.notify).not.toHaveBeenCalled();
  });

  it("never throws: a failed delivery (rejected or thrown) is only logged", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});

    install(async () => {
      throw new Error("socket server down");
    });
    expect(() => workspaceChanges.notify(WORKSPACE_ID, ["tree"])).not.toThrow();
    await flush();

    unregister?.();
    unregister = registerWorkspaceChangeNotifier({
      notify: () => {
        throw new Error("synchronous failure");
      },
    });
    expect(() => workspaceChanges.notify(WORKSPACE_ID, ["tree"])).not.toThrow();
    await flush();

    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("stops after the notifier is removed", () => {
    const notifier = install(async () => {});
    unregister?.();
    unregister = null;

    workspaceChanges.notify(WORKSPACE_ID, ["tree"]);

    expect(notifier.notify).not.toHaveBeenCalled();
  });
});

describe("workspaceChanges.notifyActivity", () => {
  it("maps a stored activity to its scopes plus the feed", () => {
    const notifier = install(async () => {});

    workspaceChanges.notifyActivity(WORKSPACE_ID, "FOLDER_MOVED", true);

    expect(notifier.notify).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      scopes: ["tree", "activity"],
    });
  });

  it("leaves the feed out when the event was not stored", () => {
    const notifier = install(async () => {});

    workspaceChanges.notifyActivity(WORKSPACE_ID, "MEMBER_LEFT", false);

    expect(notifier.notify).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      scopes: ["members", "workspace"],
    });
  });

  it("a stored comment or version event only updates the feed", () => {
    const notifier = install(async () => {});

    workspaceChanges.notifyActivity(WORKSPACE_ID, "COMMENT_ADDED", true);

    expect(notifier.notify).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      scopes: ["activity"],
    });
  });

  it("sends nothing for an unstored event that changes no list", () => {
    const notifier = install(async () => {});

    workspaceChanges.notifyActivity(WORKSPACE_ID, "COMMENT_ADDED", false);

    expect(notifier.notify).not.toHaveBeenCalled();
  });
});
