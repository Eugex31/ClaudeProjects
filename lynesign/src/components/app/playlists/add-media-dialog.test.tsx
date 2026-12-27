import { render, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

import { AddMediaDialog, type AddMediaAsset } from "@/components/app/playlists/add-media-dialog";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/app/(app)/playlists/actions", () => ({
  addItems: vi.fn(async () => ({ added: 1 })),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const clip: AddMediaAsset = {
  id: "clip-1",
  name: "Coming soon",
  kind: "VIDEO",
  thumbnailUrl: null,
  videoUrl: "http://files.test/clip.mp4?sig=1",
};

function open(assets: AddMediaAsset[]) {
  return render(
    <AddMediaDialog open onOpenChange={() => {}} playlistId="p1" assets={assets} />,
  );
}

describe("AddMediaDialog", () => {
  it("shows a frame of a video that has no thumbnail", () => {
    open([clip]);
    const video = document.querySelector("video");

    // #t=1 makes the browser draw the frame one second in, past a black opening.
    expect(video?.getAttribute("src")).toBe("http://files.test/clip.mp4?sig=1#t=1");
    expect(video?.getAttribute("preload")).toBe("metadata");
    expect(video?.muted).toBe(true);
  });

  it("falls back to the video icon when the file cannot be read", () => {
    open([clip]);
    fireEvent.error(document.querySelector("video")!);

    expect(document.querySelector("video")).toBeNull();
    expect(document.querySelector("svg.lucide-video")).not.toBeNull();
  });
});
