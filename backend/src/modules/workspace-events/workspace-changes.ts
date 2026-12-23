import type { ActivityEventType } from "../../generated/prisma/client.js";
import { logger } from "../../lib/logger.js";

/*
 * "workspace changed" signal: after a change to a workspace commits, every member's open tabs
 * are told what kind of data changed, so they reload it (the lists stay live without polling).
 * The event carries no data itself — clients refetch through the normal, authorized REST API.
 *
 * Like the activity recorder, the delivery is installed at startup (server.ts). Until then —
 * and in unit tests, which never install one — notify() does nothing.
 */

export const WORKSPACE_CHANGED_EVENT = "workspace:changed";

/**
 * What changed:
 * - tree: folders and documents (created, renamed, moved, deleted)
 * - members: the member list and roles
 * - workspace: the workspace itself (name, member count, your role)
 * - activity: the activity feed (sent once the new event is stored, so a reload includes it)
 * Clients ignore scopes they don't know.
 */
export type WorkspaceChangeScope = "tree" | "members" | "workspace" | "activity";

export interface WorkspaceChangedPayload {
  workspaceId: string;
  scopes: WorkspaceChangeScope[];
}

/** Delivers the signal (see workspace-changes.socket-notifier.ts). */
export interface WorkspaceChangeNotifier {
  notify(payload: WorkspaceChangedPayload): Promise<void>;
}

let notifier: WorkspaceChangeNotifier | null = null;

/** Installs the delivery. Returns a function that removes it again if still installed (tests). */
export function registerWorkspaceChangeNotifier(next: WorkspaceChangeNotifier): () => void {
  notifier = next;
  return () => {
    if (notifier === next) {
      notifier = null;
    }
  };
}

/**
 * Which lists (besides the activity feed itself) an activity event changes. Versions and
 * comments change no list. Plain string cases (the enum's values) keep this free of runtime
 * imports.
 */
export function scopesForActivity(type: ActivityEventType): WorkspaceChangeScope[] {
  switch (type) {
    case "DOCUMENT_CREATED":
    case "DOCUMENT_RENAMED":
    case "DOCUMENT_MOVED":
    case "DOCUMENT_DELETED":
    case "FOLDER_CREATED":
    case "FOLDER_RENAMED":
    case "FOLDER_MOVED":
    case "FOLDER_DELETED":
      return ["tree"];
    case "MEMBER_JOINED":
    case "MEMBER_REMOVED":
    case "MEMBER_LEFT":
    case "MEMBER_ROLE_CHANGED":
    case "OWNERSHIP_TRANSFERRED":
      // The member count and roles shown with the workspace change too
      return ["members", "workspace"];
    default:
      return [];
  }
}

export const workspaceChanges = {
  /**
   * Tells the workspace's members what changed. Call only after the change has committed.
   * Fire-and-forget: never throws and never delays the caller's response.
   */
  notify(workspaceId: string, scopes: readonly WorkspaceChangeScope[]): void {
    const current = notifier;
    if (!current || scopes.length === 0) return;
    let delivery: Promise<void>;
    try {
      delivery = current.notify({ workspaceId, scopes: [...scopes] });
    } catch (err) {
      delivery = Promise.reject(err);
    }
    delivery.catch((err: unknown) => {
      logger.warn({ err, workspaceId, scopes }, "Failed to send workspace:changed");
    });
  },

  /**
   * notify() for an activity event: the lists it changes, plus the feed when the event was
   * stored. Sends nothing for an event that changes no list and was not stored.
   */
  notifyActivity(workspaceId: string, type: ActivityEventType, stored: boolean): void {
    if (!notifier) return;
    const scopes = scopesForActivity(type);
    workspaceChanges.notify(workspaceId, stored ? [...scopes, "activity"] : scopes);
  },
};
