import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

import { imageSize } from "@/lib/media/image-size";
import { jpegFrame, jpegHeader, jpegSegment, pngHeader } from "@/test/helpers/images";

const read = (...bytes: number[]) => imageSize(Uint8Array.from(bytes));
const SOI = [0xff, 0xd8];

describe("imageSize", () => {
  it("reads a real PNG", () => {
    expect(imageSize(readFileSync("src/test/fixtures/sample.png"))).toEqual({
      width: 8,
      height: 8,
    });
  });

  it.each([
    ["a PNG", pngHeader(10_000, 3)],
    ["a JPEG", jpegHeader(10_000, 3)],
    ["a progressive JPEG", [...SOI, ...jpegFrame(10_000, 3, 0xc2)]],
  ])("reads the width and height of %s", (_, bytes) => {
    expect(read(...bytes)).toEqual({ width: 10_000, height: 3 });
  });

  it.each(["GIF87a", "GIF89a"])("reads the size of a %s", (signature) => {
    const head = [...signature].map((c) => c.charCodeAt(0));
    // 4001 x 300, little end first.
    expect(read(...head, 0xa1, 0x0f, 0x2c, 0x01)).toEqual({ width: 4001, height: 300 });
  });

  it("is null for a GIF cut short", () => {
    expect(read(0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0)).toBeNull();
  });

  it("reads a PNG wider than two bytes can say", () => {
    expect(read(...pngHeader(70_000, 1))).toEqual({ width: 70_000, height: 1 });
  });

  it("passes over tables, restart markers and padding before a JPEG's frame", () => {
    const tables = [
      ...jpegSegment(0xc4, [1, 2, 3, 4, 5, 6, 7, 8]),
      ...jpegSegment(0xdb, [1, 2, 3]),
    ];

    expect(read(...SOI, ...tables, 0xff, 0x01, 0xff, 0xff, ...jpegFrame(40, 30))).toEqual({
      width: 40,
      height: 30,
    });
  });

  it.each([
    ["nothing", []],
    ["not an image", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ["a PNG signature alone", pngHeader(8, 8).slice(0, 8)],
    ["a PNG cut short", pngHeader(8, 8).slice(0, 23)],
    ["a PNG that starts with another chunk", pngHeader(8, 8).map((b, i) => (i === 12 ? 0x74 : b))],
    ["a PNG of no width", pngHeader(0, 8)],
    ["a JPEG's start alone", SOI],
    ["a JPEG cut inside its frame header", [...SOI, ...jpegFrame(8, 8).slice(0, 8)]],
    ["a JPEG with picture data and no frame", [...SOI, ...jpegSegment(0xda, [0]), ...jpegFrame(8, 8)]],
    ["a JPEG that ends before a frame", [...SOI, 0xff, 0xd9, ...jpegFrame(8, 8)]],
    ["a JPEG segment of no length", [...SOI, 0xff, 0xe0, 0, 0, ...jpegFrame(8, 8)]],
    ["a JPEG of no height", [...SOI, ...jpegFrame(8, 0)]],
    ["bytes between a JPEG's segments", [...SOI, 0x00, ...jpegFrame(8, 8)]],
  ])("reads no size from %s", (_, bytes) => {
    expect(read(...bytes)).toBeNull();
  });
});
