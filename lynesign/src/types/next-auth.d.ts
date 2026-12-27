import type { DefaultSession } from "next-auth";
import type { PlatformRole } from "@prisma/client";

declare module "next-auth" {
  /**
   * The app runs database sessions and enriches `session.user` in the `session`
   * callback (see `src/lib/auth/config.ts`) with the row's `id` and
   * `platformRole`, so route handlers can authorize without a second query.
   */
  interface Session {
    user: {
      id: string;
      platformRole: PlatformRole | null;
    } & DefaultSession["user"];
  }
}
