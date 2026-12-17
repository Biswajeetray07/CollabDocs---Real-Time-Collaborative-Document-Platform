import { rateLimit } from "../../middleware/rate-limit.middleware.js";

const HOUR_MS = 60 * 60 * 1000;

/** Invitations one user may create per hour (each one sends an email). */
export const CREATE_INVITATION_HOURLY_LIMIT = 20;

/**
 * Creating an invitation sends an email to any address the inviter types. Anyone can create a
 * workspace and so become its OWNER, so without a limit our mail server could be used to send
 * bulk mail. Keyed on the authenticated user (placed after `authenticate`); every request
 * counts, successful or not, like the auth limits (SEC-01). In-process, like those limits.
 */
export const createInvitationUserLimit = rateLimit({
  name: "create-invitation:user",
  windowMs: HOUR_MS,
  max: CREATE_INVITATION_HOURLY_LIMIT,
  key: (req) => (req.user ? `user|${req.user.id}` : null),
});

/** Clears the invitation rate-limit windows (tests only). */
export function resetInvitationRateLimits(): void {
  createInvitationUserLimit.limiter.reset();
}
