import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { UserRole } from "./generated/prisma/enums";
import { LOGIN_RATE_LIMITED_CODE, LoginThrottledError } from "./modules/auth/login-throttle";
import { invalidateUserSessions, verifyCredentials } from "./modules/auth/service";

class RateLimitedSignInError extends CredentialsSignin {
  code = LOGIN_RATE_LIMITED_CODE;
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  secret: process.env.AUTH_SECRET,
  trustHost: true,
  useSecureCookies: process.env.AUTH_USE_SECURE_COOKIES !== "false",
  pages: { signIn: "/login" },
  session: {
    strategy: "jwt",
    maxAge: 8 * 60 * 60,
    updateAge: 60 * 60,
  },
  providers: [
    Credentials({
      credentials: {
        username: { label: "登录名", type: "text" },
        password: { label: "密码", type: "password" },
      },
      authorize: async (credentials) => {
        try {
          return await verifyCredentials(credentials);
        } catch (error) {
          if (error instanceof LoginThrottledError) {
            throw new RateLimitedSignInError();
          }
          throw error;
        }
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.role = user.role;
        token.sessionVersion = user.sessionVersion;
      }
      return token;
    },
    session({ session, token }) {
      session.user.id = token.sub ?? "";
      const tokenRole = typeof token.role === "string" ? token.role : "";
      session.user.role = Object.values(UserRole).includes(tokenRole as UserRole) ? tokenRole as UserRole : "TECHNICIAN";
      session.user.sessionVersion = typeof token.sessionVersion === "number" ? token.sessionVersion : -1;
      return session;
    },
  },
  events: {
    async signOut(message) {
      if ("token" in message && message.token?.sub) {
        await invalidateUserSessions(message.token.sub);
      }
    },
  },
});
