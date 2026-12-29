/** The headers of image files, enough for a size to be read from them. */

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const u32 = (n: number) => [...u16(n >>> 16), ...u16(n & 0xffff)];

/** A PNG's signature and first chunk. */
export function pngHeader(width: number, height: number): number[] {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const chunk = [...u32(13), ...ascii("IHDR"), ...u32(width), ...u32(height), 8, 2, 0, 0, 0];
  return [...signature, ...chunk];
}

/** A JPEG segment: its marker, then its length, which counts itself. */
export function jpegSegment(marker: number, body: number[]): number[] {
  return [0xff, marker, ...u16(body.length + 2), ...body];
}

/** The frame header of a JPEG, baseline unless another marker is given. */
export function jpegFrame(width: number, height: number, marker = 0xc0): number[] {
  return jpegSegment(marker, [8, ...u16(height), ...u16(width), 1, 1, 0x11, 0]);
}

/** A JPEG's start, the usual JFIF segment and the frame header. */
export function jpegHeader(width: number, height: number): number[] {
  const jfif = jpegSegment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  return [0xff, 0xd8, ...jfif, ...jpegFrame(width, height)];
}
