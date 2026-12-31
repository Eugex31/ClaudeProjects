import { describe, it, expect, vi, beforeEach } from "vitest";

import {
  offerReleaseAction,
  publishReleaseAction,
  startReleaseUploadAction,
} from "@/app/admin/releases/actions";

const start = vi.fn(async (size: number) => ({ error: `size ${size}` }));
const publish = vi.fn(async (key: string) => ({ version: key }));
const offer = vi.fn(async (...args: unknown[]) => ({ count: args.length }));
vi.mock("@/lib/platform/releases", () => ({
  startReleaseUpload: (size: number) => start(size),
  publishRelease: (key: string) => publish(key),
  offerRelease: (...args: unknown[]) => offer(...args),
}));
const revalidate = vi.fn();
vi.mock("next/cache", () => ({
  revalidatePath: (path: string, type?: string) => revalidate(path, type),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the release actions", () => {
  it("starts an upload without refreshing anything", async () => {
    await expect(startReleaseUploadAction(7)).resolves.toEqual({ error: "size 7" });
    expect(revalidate).not.toHaveBeenCalled();
  });

  it("publishes and refreshes the releases and the device pages", async () => {
    await expect(publishReleaseAction("k")).resolves.toEqual({ version: "k" });

    expect(revalidate).toHaveBeenCalledWith("/admin/releases", undefined);
    expect(revalidate).toHaveBeenCalledWith("/admin/devices", "layout");
  });

  it("sends a release and refreshes the device pages", async () => {
    await expect(offerReleaseAction("r1", ["d1"], true)).resolves.toEqual({ count: 3 });

    expect(offer).toHaveBeenCalledWith("r1", ["d1"], true);
    expect(revalidate).toHaveBeenCalledWith("/admin/devices", "layout");
  });
});
