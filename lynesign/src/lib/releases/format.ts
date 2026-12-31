/**
 * The release file: what LyneSign signs, the server checks and a Pi installs.
 * The helper on the Pi bundles this, so it imports Node's own modules only.
 *
 *   heading | Ed25519 signature over heading and contents (64 bytes) | contents
 *
 * The contents are gzipped JSON, `{ version, files: [{ path, mode, data }] }`,
 * with `data` in base64 and `path` relative to the folder of the release. Nothing
 * in the contents is read before the signature has been checked.
 */

import { sign, verify } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

export type ReleaseFile = { path: string; mode: number; data: Buffer };
export type ReleaseContents = { version: string; files: ReleaseFile[] };

const HEADING = Buffer.from("LYNESIGN-RELEASE-1\n");
const SIGNATURE_BYTES = 64;
const MAX_UNPACKED_BYTES = 100 * 1024 * 1024;

/** As `player/build.mjs` numbers a build. A Pi names a folder after it. */
const VERSION = /^\d{8}\.\d{4}$/;
/** One name in a path. It cannot start with a dot, so it is never `.` or `..`. */
const NAME = /^(?!\.)[A-Za-z0-9._ -]+$/;
const TOP_FILES = ["agent.mjs", "kiosk.sh", "splash.png"];
/** A Pi without any one of these has no player, or shows nothing. */
const REQUIRED = [...TOP_FILES, "page/index.html"];

export function isReleaseVersion(value: unknown): value is string {
  return typeof value === "string" && VERSION.test(value);
}

/** The player program, the browser start script, the background or a file of the page. */
function isReleasePath(path: unknown): path is string {
  if (typeof path !== "string") return false;
  if (TOP_FILES.includes(path)) return true;
  const [top, ...rest] = path.split("/");
  return top === "page" && rest.length > 0 && rest.every((name) => NAME.test(name));
}

/** Throws unless this is a version and files a Pi may be given. */
function check(version: unknown, files: unknown): asserts version is string {
  if (!isReleaseVersion(version)) {
    throw new Error("The release has no proper version.");
  }
  if (!Array.isArray(files) || files.length === 0) throw new Error("The release has no files.");

  const seen = new Set<string>();
  for (const file of files as Partial<ReleaseFile>[]) {
    const { path, mode } = file ?? {};
    if (!isReleasePath(path) || seen.has(path)) {
      throw new Error(`The release has a path a Pi does not take: ${JSON.stringify(path)}`);
    }
    seen.add(path);
    // Permissions only: no setuid, setgid or sticky bit.
    if (!Number.isInteger(mode) || mode! < 0 || mode! > 0o777) {
      throw new Error(`The release has a wrong mode for ${path}.`);
    }
  }

  const missing = REQUIRED.find((path) => !seen.has(path));
  if (missing) throw new Error(`The release is missing ${missing}.`);
  checkNames(seen);
}

/**
 * Throws when a path is also a folder of another, or two names differ only by
 * case: not every card and computer keeps those apart.
 */
function checkNames(paths: Set<string>): void {
  const taken = new Map<string, { name: string; isFile: boolean }>();
  for (const path of paths) {
    const parts = path.split("/");
    for (let depth = 1; depth <= parts.length; depth++) {
      const name = parts.slice(0, depth).join("/");
      const isFile = depth === parts.length;
      const other = taken.get(name.toLowerCase());
      if (other && (other.name !== name || other.isFile !== isFile)) {
        throw new Error(`The release has a path a Pi does not take: ${JSON.stringify(path)}`);
      }
      taken.set(name.toLowerCase(), { name, isFile });
    }
  }
}

export function packRelease(
  version: string,
  files: ReleaseFile[],
  privateKeyPem: string,
): Buffer {
  check(version, files);
  const contents = gzipSync(
    JSON.stringify({
      version,
      files: files.map(({ path, mode, data }) => ({ path, mode, data: data.toString("base64") })),
    }),
  );
  const signature = sign(null, Buffer.concat([HEADING, contents]), privateKeyPem);
  return Buffer.concat([HEADING, signature, contents]);
}

/** The version and files of a release LyneSign signed. Throws for anything else. */
export function openRelease(bytes: Buffer, publicKeyPem: string): ReleaseContents {
  const start = HEADING.length + SIGNATURE_BYTES;
  if (bytes.length <= start || !bytes.subarray(0, HEADING.length).equals(HEADING)) {
    throw new Error("That file is not a LyneSign release.");
  }
  const signature = bytes.subarray(HEADING.length, start);
  const contents = bytes.subarray(start);
  if (!verify(null, Buffer.concat([HEADING, contents]), publicKeyPem, signature)) {
    throw new Error("That file is not signed by LyneSign.");
  }

  const json = gunzipSync(contents, { maxOutputLength: MAX_UNPACKED_BYTES }).toString("utf8");
  const { version, files } = (JSON.parse(json) ?? {}) as { version?: unknown; files?: unknown };
  check(version, files);
  return {
    version,
    files: (files as { path: string; mode: number; data: unknown }[]).map(
      ({ path, mode, data }) => {
        if (typeof data !== "string") throw new Error(`The release has no data for ${path}.`);
        return { path, mode, data: Buffer.from(data, "base64") };
      },
    ),
  };
}
