import { getIO, getUserRoom } from "../../lib/socket.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import {
  WORKSPACE_CHANGED_EVENT,
  type WorkspaceChangeNotifier,
  type WorkspaceChangedPayload,
} from "./workspace-changes.js";

/**
 * Sends `workspace:changed` to the personal room of every current member, so every open tab
 * of every member gets it — without per-workspace rooms to keep in sync with memberships:
 * someone who just joined is included, someone just removed is not (they get
 * `workspace:membership:revoked` instead).
 */
export class SocketWorkspaceChangeNotifier implements WorkspaceChangeNotifier {
  async notify(payload: WorkspaceChangedPayload): Promise<void> {
    const memberIds = await membershipRepository.findMemberUserIds(payload.workspaceId);
    if (memberIds.length === 0) return;

    // One emit to all rooms: a socket in several of them still receives it once.
    getIO().to(memberIds.map(getUserRoom)).emit(WORKSPACE_CHANGED_EVENT, payload);
  }
}

export const socketWorkspaceChangeNotifier = new SocketWorkspaceChangeNotifier();
