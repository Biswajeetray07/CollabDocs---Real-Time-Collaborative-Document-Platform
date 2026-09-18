/**
 * User Data Transfer Object (DTO)
 *
 * Defines the safe, sanitized user profile returned by endpoints.
 * Never includes sensitive fields like passwordHash.
 */
export interface UserDTO {
  id: string;
  email: string;
  name: string | null;
  isEmailVerified: boolean;
  createdAt: Date;
}

export function toUserDTO(user: {
  id: string;
  email: string;
  name: string | null;
  isEmailVerified: boolean;
  createdAt: Date;
}): UserDTO {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    isEmailVerified: user.isEmailVerified,
    createdAt: user.createdAt,
  };
}
