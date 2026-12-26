import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createStore } from "./store";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lynesign-store-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("createStore", () => {
  it("returns null for a missing or corrupt file", async () => {
    const store = createStore(dir);
    await writeFile(join(dir, "torn.json"), '{"serverUrl":');
    await writeFile(join(dir, "zeroed.json"), "\0\0\0\0");

    expect(await store.readJson("missing.json")).toBeNull();
    expect(await store.readJson("torn.json")).toBeNull();
    expect(await store.readJson("zeroed.json")).toBeNull();
  });

  it("keeps the previous value when a write is interrupted", async () => {
    const store = createStore(dir);
    await store.writeJson("device.json", { screenId: "old" });
    await writeFile(join(dir, "device.json.tmp"), '{"screenId":"ne');

    expect(await createStore(dir).readJson("device.json")).toEqual({ screenId: "old" });

    await store.writeJson("device.json", { screenId: "new" });
    expect(await store.readJson("device.json")).toEqual({ screenId: "new" });
  });

  it("creates its directory and takes overlapping writes in call order", async () => {
    const store = createStore(join(dir, "data"));

    await Promise.all([
      store.writeJson("content.json", { revision: 1 }),
      store.writeJson("content.json", { revision: 2 }),
    ]);

    expect(await store.readJson("content.json")).toEqual({ revision: 2 });
  });

  it("removes a value and ignores one that is already gone", async () => {
    const store = createStore(dir);
    await store.writeJson("device.json", { screenId: "s" });

    await store.remove("device.json");
    await store.remove("device.json");

    expect(await store.readJson("device.json")).toBeNull();
  });
});
