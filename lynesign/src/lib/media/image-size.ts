/**
 * The width and height a PNG, JPEG or GIF says it has, read from its header. A small
 * file can say a huge size, and a screen has to decode all of it.
 */

export type ImageSize = { width: number; height: number };

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** "IHDR", which the first chunk of every PNG is called. */
const PNG_HEADER = [0x49, 0x48, 0x44, 0x52];

const has = (bytes: Uint8Array, at: number, expected: number[]) =>
  expected.every((byte, i) => bytes[at + i] === byte);

/** The big endian number of `length` bytes at `at`. */
function number(bytes: Uint8Array, at: number, length: number): number {
  let value = 0;
  for (let i = 0; i < length; i++) value = value * 256 + bytes[at + i];
  return value;
}

const sized = (width: number, height: number): ImageSize | null =>
  width > 0 && height > 0 ? { width, height } : null;

function pngSize(bytes: Uint8Array): ImageSize | null {
  // The signature, the chunk's length and name, then the width and height.
  if (bytes.length < 24 || !has(bytes, 12, PNG_HEADER)) return null;
  return sized(number(bytes, 16, 4), number(bytes, 20, 4));
}

/** The markers of a JPEG's frame header. C4, C8 and CC among them are not. */
function isFrame(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
}

/** Walks the segments before the picture data, looking for the frame header. */
function jpegSize(bytes: Uint8Array): ImageSize | null {
  let at = 2;
  while (at + 1 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    // Any number of FF bytes may pad the space before a marker.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    at += 2;
    // These stand alone, with no length after them.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    // The picture data, or the end, with no frame header before it.
    if (marker === 0xd9 || marker === 0xda) return null;
    if (isFrame(marker)) {
      // The length, the precision, then the height and width.
      if (at + 7 > bytes.length) return null;
      return sized(number(bytes, at + 5, 2), number(bytes, at + 3, 2));
    }
    const length = number(bytes, at, 2);
    if (!(length >= 2)) return null;
    at += length;
  }
  return null;
}

const GIF_SIGNATURES = ["GIF87a", "GIF89a"].map((text) => [...text].map((c) => c.charCodeAt(0)));

/** The size follows the signature, each number little end first. */
function gifSize(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 10) return null;
  return sized(bytes[6] + bytes[7] * 256, bytes[8] + bytes[9] * 256);
}

/** Null for anything that is not a PNG, JPEG or GIF with a size that can be read. */
export function imageSize(bytes: Uint8Array): ImageSize | null {
  if (has(bytes, 0, PNG_SIGNATURE)) return pngSize(bytes);
  if (has(bytes, 0, [0xff, 0xd8])) return jpegSize(bytes);
  if (GIF_SIGNATURES.some((signature) => has(bytes, 0, signature))) return gifSize(bytes);
  return null;
}
