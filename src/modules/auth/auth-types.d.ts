import type { DefaultSession } from "next-auth";
import type { UserRole } from "../../generated/prisma/enums";

declare module "next-auth" {
  interface User {
    role?: UserRole;
    sessionVersion?: number;
  }

  interface Session {
    user: {
      id: string;
      role: UserRole;
      sessionVersion: number;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    role?: UserRole;
    sessionVersion?: number;
  }
}
