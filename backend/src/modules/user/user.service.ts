import { toUserDTO, type UserDTO } from "./user.dto.js";
import type { AuthUser } from "../../types/express.js";
import type { UpdateProfileInput } from "./user.validator.js";
import { userRepository } from "./user.repository.js";
import { syncConnectedUserName } from "./user.socket-sync.js";
import { Prisma } from "../../generated/prisma/client.js";
import { NotFoundError } from "../../errors/app.error.js";

export class UserService {
  /**
   * Retrieves the current user profile.
   *
   * Optimization: If the authenticate middleware already populated the required fields,
   * it directly formats and returns the UserDTO without making a redundant second database query.
   * Otherwise, it queries the database through UserRepository.
   */
  async getCurrentUser(authUser: AuthUser): Promise<UserDTO> {
    return toUserDTO(authUser);
  }

  /** Updates the current user's display name and refreshes it on their open sockets. */
  async updateProfile(userId: string, input: UpdateProfileInput): Promise<UserDTO> {
    let user;
    try {
      user = await userRepository.updateName(userId, input.name);
    } catch (error) {
      // The account can be deleted between authentication and this write
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2025"
      ) {
        throw new NotFoundError("User not found");
      }
      throw error;
    }

    await syncConnectedUserName(user.id, user.name);
    return toUserDTO(user);
  }
}

export const userService = new UserService();
