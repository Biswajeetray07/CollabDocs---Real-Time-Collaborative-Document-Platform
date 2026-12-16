import { describe, it, expect, vi, beforeEach } from "vitest";
import { userService } from "./user.service.js";
import { userRepository } from "./user.repository.js";
import { syncConnectedUserName } from "./user.socket-sync.js";
import { Prisma } from "../../generated/prisma/client.js";
import { NotFoundError } from "../../errors/app.error.js";

vi.mock("./user.repository.js", () => ({
  userRepository: { updateName: vi.fn() },
}));

vi.mock("./user.socket-sync.js", () => ({
  syncConnectedUserName: vi.fn(),
}));

const mockUpdateName = vi.mocked(userRepository.updateName);
const mockSync = vi.mocked(syncConnectedUserName);

const USER_ID = "00000000-0000-4000-8000-000000000001";
const CREATED_AT = new Date("2026-10-01T09:30:00.000Z");

function p2025() {
  return new Prisma.PrismaClientKnownRequestError("No record was found for an update.", {
    code: "P2025",
    clientVersion: "7.10.0",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSync.mockResolvedValue(undefined);
});

describe("UserService.updateProfile", () => {
  it("saves the name, refreshes it on the user's sockets and returns the profile", async () => {
    mockUpdateName.mockResolvedValue({
      id: USER_ID,
      email: "member@example.com",
      name: "New Name",
      isEmailVerified: true,
      createdAt: CREATED_AT,
    });

    const result = await userService.updateProfile(USER_ID, { name: "New Name" });

    expect(mockUpdateName).toHaveBeenCalledWith(USER_ID, "New Name");
    expect(mockSync).toHaveBeenCalledWith(USER_ID, "New Name");
    expect(result).toEqual({
      id: USER_ID,
      email: "member@example.com",
      name: "New Name",
      isEmailVerified: true,
      createdAt: CREATED_AT,
    });
  });

  it("reports a user deleted mid-request as 404 User not found, without touching sockets", async () => {
    mockUpdateName.mockRejectedValue(p2025());

    const error = await userService.updateProfile(USER_ID, { name: "New Name" }).catch((e) => e);

    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.message).toBe("User not found");
    expect(mockSync).not.toHaveBeenCalled();
  });

  it("rethrows other database errors unchanged", async () => {
    const failure = new Error("connection reset");
    mockUpdateName.mockRejectedValue(failure);

    await expect(userService.updateProfile(USER_ID, { name: "New Name" })).rejects.toBe(failure);
    expect(mockSync).not.toHaveBeenCalled();
  });
});
