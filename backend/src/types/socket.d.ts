import type { AuthUser } from "./express.js";

declare module "socket.io" {
  interface SocketData {
    user: AuthUser;
    userId: string;
    tokenExp: number;
  }
}

