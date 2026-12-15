import { prisma } from "../../lib/prisma.js";

export class UserRepository {
  /**
   * Finds a user by ID and selects safe profile fields, plus tokenVersion for
   * access-token revocation checks (callers must not expose it).
   */
  async findById(id: string) {
    return prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        name: true,
        isEmailVerified: true,
        createdAt: true,
        tokenVersion: true,
      },
    });
  }
}

export const userRepository = new UserRepository();
