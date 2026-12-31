/** A release file is only opened when LyneSign signed it and every path in it is one a Pi takes. */

import { generateKeyPairSync, sign } from "node:crypto";
import { gzipSync } from "node:zlib";
import { describe, it, expect } from "vitest";

import { openRelease, packRelease } from "@/lib/releases/format";

const MAGIC = Buffer.from("LYNESIGN-RELEASE-1\n");
const VERSION = "20261230.1200";

const keys = () =>
  generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

const { publicKey, privateKey } = keys();

const file = (path: string, data = "x", mode = 0o644) => ({ path, mode, data: Buffer.from(data) });

/** A file signed with the right key around any payload, as only a faulty packer would. */
function signed(payload: unknown) {
  const body = gzipSync(JSON.stringify(payload));
  return Buffer.concat([MAGIC, sign(null, Buffer.concat([MAGIC, body]), privateKey), body]);
}

const entry = (path: string, mode = 0o644) => ({ path, mode, data: "eA==" });

const files = [
  { path: "agent.mjs", mode: 0o644, data: Buffer.from("console.log(1)") },
  { path: "kiosk.sh", mode: 0o755, data: Buffer.from("#!/bin/sh\n") },
  { path: "splash.png", mode: 0o644, data: Buffer.from([0x89, 0x50, 0, 255]) },
  { path: "page/index.html", mode: 0o644, data: Buffer.from("<!doctype html>") },
  { path: "page/assets/index-Ab_1-x.js", mode: 0o644, data: Buffer.alloc(0) },
];

describe("a release file", () => {
  it("opens to what was packed", () => {
    expect(openRelease(packRelease(VERSION, files, privateKey), publicKey)).toEqual({
      version: VERSION,
      files,
    });
  });

  it.each([
    ["its first byte", () => 0],
    ["its signature", () => MAGIC.length + 3],
    ["its contents", (length: number) => length - 20],
    ["its last byte", (length: number) => length - 1],
  ])("is refused with %s changed", (_label, at) => {
    const bytes = packRelease(VERSION, files, privateKey);
    bytes[at(bytes.length)] ^= 1;
    expect(() => openRelease(bytes, publicKey)).toThrow();
  });

  it("is refused when another key signed it", () => {
    const bytes = packRelease(VERSION, files, keys().privateKey);
    expect(() => openRelease(bytes, publicKey)).toThrow("not signed by LyneSign");
  });

  it.each([
    ["nothing", Buffer.alloc(0)],
    ["a few bytes", Buffer.from("LYNE")],
    ["only the heading", MAGIC],
    ["some other file", Buffer.alloc(500, 7)],
  ])("is refused when it is %s", (_label, bytes) => {
    expect(() => openRelease(bytes, publicKey)).toThrow("not a LyneSign release");
  });

  it.each([
    "../agent.mjs",
    "page/../agent.mjs",
    "page/../../etc/passwd",
    "page/..",
    "page/./a",
    "page//a",
    "page/",
    "page",
    "/agent.mjs",
    "/page/a",
    "C:/agent.mjs",
    "page\\a",
    "page/a\\..\\..\\b",
    "page/a\u0000b",
    "helper.mjs",
    "release-key.pub",
    "other/a",
    "agent.mjs/a",
    "",
  ])("takes no file at %j", (path) => {
    expect(() => packRelease(VERSION, [file(path)], privateKey)).toThrow("path");
    expect(() =>
      openRelease(signed({ version: VERSION, files: [entry(path)] }), publicKey),
    ).toThrow("path");
  });

  it("takes no path twice", () => {
    expect(() => packRelease(VERSION, [file("agent.mjs"), file("agent.mjs")], privateKey)).toThrow(
      "path",
    );
    const twice = { version: VERSION, files: [entry("page/a"), entry("page/a")] };
    expect(() => openRelease(signed(twice), publicKey)).toThrow("path");
  });

  it.each(["agent.mjs", "kiosk.sh", "splash.png", "page/index.html"])(
    "takes no release without %s, which a Pi cannot run without",
    (missing) => {
      const rest = files.filter(({ path }) => path !== missing);
      expect(() => packRelease(VERSION, rest, privateKey)).toThrow(missing);
      const payload = { version: VERSION, files: rest.map(({ path }) => entry(path)) };
      expect(() => openRelease(signed(payload), publicKey)).toThrow(missing);
    },
  );

  it.each([
    ["a path that is also a folder", ["page/a", "page/a/b"]],
    ["a folder that is also a path", ["page/a/b", "page/a"]],
    ["two files that differ only by case", ["page/a.js", "page/A.js"]],
    ["two folders that differ only by case", ["page/x/a", "page/X/b"]],
    ["a file and a folder that differ only by case", ["page/a", "page/A/b"]],
  ])("takes no %s", (_label, extra) => {
    const all = [...files, ...extra.map((path) => file(path))];
    expect(() => packRelease(VERSION, all, privateKey)).toThrow("path");
    const payload = { version: VERSION, files: all.map(({ path }) => entry(path)) };
    expect(() => openRelease(signed(payload), publicKey)).toThrow("path");
  });

  it.each(["", "1.0", "../20261230.1200", "20261230.1200/x", "20261230.12000"])(
    "takes no version %j",
    (version) => {
      expect(() => packRelease(version, files, privateKey)).toThrow("version");
      expect(() =>
        openRelease(signed({ version, files: [entry("agent.mjs")] }), publicKey),
      ).toThrow("version");
    },
  );

  it.each([
    ["no files", { version: VERSION, files: [] }],
    ["files that are not a list", { version: VERSION, files: "agent.mjs" }],
    ["a file that is nothing", { version: VERSION, files: [null] }],
    ["a mode with more than permissions", { version: VERSION, files: [entry("agent.mjs", 0o4755)] }],
    ["data that is not text", { version: VERSION, files: [{ path: "agent.mjs", mode: 420 }] }],
    ["nothing at all", null],
  ])("is refused with %s, however it is signed", (_label, payload) => {
    expect(() => openRelease(signed(payload), publicKey)).toThrow();
  });
});
