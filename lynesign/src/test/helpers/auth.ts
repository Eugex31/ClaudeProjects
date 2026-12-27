/**
 * What `auth()` gives server code for a session cookie. next-auth cannot be
 * loaded outside Next, so this runs Auth.js itself and wraps the session callback
 * as next-auth's `getSession` does: the database `User` row first, then whatever
 * the callback returns laid over it.
 */

import { Auth } from "@auth/core";
import type { Session } from "next-auth";
import { authConfig } from "@/lib/auth/config";
import { SESSION_COOKIE } from "@/lib/auth/session";

export async function serverAuth(sessionToken: string): Promise<Session | null> {
  const callback = authConfig.callbacks!.session!;
  const response = (await Auth(
    new Request("http://localhost/api/auth/session", {
      headers: { cookie: `${SESSION_COOKIE}=${sessionToken}` },
    }),
    {
      ...authConfig,
      basePath: "/api/auth",
      secret: "test-only-secret",
      trustHost: true,
      callbacks: {
        ...authConfig.callbacks,
        async session(args) {
          const session = await callback(args);
          return { user: (args as { user?: unknown }).user, ...session } as typeof session;
        },
      },
    },
  )) as Response;
  return (await response.json()) as Session | null;
}
