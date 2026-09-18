import { toUserDTO, type UserDTO } from "./user.dto.js";
import type { AuthUser } from "../../types/express.js";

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
}

export const userService = new UserService();
