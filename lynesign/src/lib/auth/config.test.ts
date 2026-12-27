/**
 * What `/api/auth/session` sends to the browser. Run through Auth.js itself,
 * which hands the session callback the whole `Session` and `User` rows.
 */

import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { Auth } from "@auth/core";
import { prisma } from "@/lib/db/root";
import { authConfig } from "@/lib/auth/config";
import { createCredentialsSession, SESSION_COOKIE } from "@/lib/auth/session";
import { serverAuth } from "@/test/helpers/auth";

/** A signed-in MANAGER's session, read the way a browser reads it. */
async function readSession(platformRemovedAt: Date | null = null) {
  const user = await prisma.user.create({
    data: {
      email: `s-${randomUUID()}@example.test`,
      name: "Sam",
      hashedPassword: `hash-${randomUUID()}`,
      platformRole: "MANAGER",
      platformRemovedAt,
    },
  });
  const token = await createCredentialsSession(user.id);
  const response = (await Auth(
    new Request("http://localhost/api/auth/session", {
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
    }),
    { ...authConfig, basePath: "/api/auth", secret: "test-only-secret", trustHost: true },
  )) as Response;
  const text = await response.text();
  return { user, token, text, body: JSON.parse(text) };
}

describe("the session address", () => {
  it("returns the public fields and nothing else", async () => {
    const { user, token, text, body } = await readSession();

    expect(Object.keys(body).sort()).toEqual(["expires", "user"]);
    expect(Object.keys(body.user).sort()).toEqual(["email", "id", "name", "platformRole"]);
    expect(body.user).toEqual({
      id: user.id,
      email: user.email,
      name: "Sam",
      platformRole: "MANAGER",
    });
    expect(Date.parse(body.expires)).toBeGreaterThan(Date.now());
    expect(text).not.toContain(token);
    expect(text).not.toContain(user.hashedPassword);
  });

  it("reads as signed out for a removed person", async () => {
    const { token, body } = await readSession(new Date());

    expect(Object.keys(body)).toEqual(["expires"]);
    // Server code gets the whole `User` row unless the callback empties it.
    expect((await serverAuth(token))?.user).toBeUndefined();
  });
});
