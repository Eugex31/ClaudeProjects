import type { NextAuthConfig } from "next-auth";
import type { User } from "@prisma/client";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { prisma } from "@/lib/db/root";

const THIRTY_DAYS_SECONDS = 60 * 60 * 24 * 30;

/**
 * Auth.js configuration for LyneSign.
 *
 * Database sessions only, never JWT. Credential (email + password) login does
 * NOT go through a NextAuth `CredentialsProvider` (that provider forces JWT
 * sessions); instead `src/lib/auth/session.ts#createCredentialsSession` writes a
 * `Session` row directly, identical to what `PrismaAdapter` writes for any other
 * sign-in, so `auth()` reads both the same way. This mirrors the sibling
 * mailpilot project.
 *
 * `providers` is intentionally empty for this increment. Auth.js v5 accepts an
 * adapter-only config and may log a benign "no providers" notice on boot.
 */
export const authConfig: NextAuthConfig = {
  adapter: PrismaAdapter(prisma),
  session: { strategy: "database", maxAge: THIRTY_DAYS_SECONDS },
  pages: { signIn: "/login" },
  providers: [],
  callbacks: {
    // What this returns is what `/api/auth/session` sends to the browser, and what
    // it is given holds the whole `Session` and `User` rows, token and password
    // hash included. So it builds a new object, naming each field.
    async session({ session, user }) {
      const row = user as Partial<Pick<User, "platformRole" | "platformRemovedAt">>;
      // A removed team member is signed out, however their session was made.
      // `user` has to be named to be emptied: next-auth's `auth()` puts the whole
      // `User` row there first and lays this result over it.
      if (row.platformRemovedAt) return { expires: session.expires, user: undefined };
      return {
        expires: session.expires,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          platformRole: row.platformRole ?? null,
        },
      };
    },
  },
};
