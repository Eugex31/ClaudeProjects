// The web server the player page talks to. It listens on this machine only, but
// any web page open in a browser here, or one that has its own name resolve to
// 127.0.0.1, could still send it requests. So it answers only to its own names,
// takes a POST only with a header such a page cannot send without permission,
// and never gives that permission: no CORS headers. Nor may it be framed: a web
// item showing this page would run a second player and record everything twice.

import { open, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { pipeline } from "node:stream";

import { normalizeCode } from "../../src/lib/pairing";
import type { AiredReport } from "../shared/protocol";
import { ALREADY_PAIRED, type createAgent } from "./agent";
import { MANAGED, type createFleet } from "./fleet";
import type { createMediaCache } from "./media";
import type { createWifi } from "./wifi";

const LOCAL_HOST = /^(localhost|127\.0\.0\.1)(:\d+)?$/i;
const MAX_BODY_BYTES = 64 * 1024;
/** Sent with every answer. */
const SAFETY_HEADERS = { "x-frame-options": "DENY", "x-content-type-options": "nosniff" };
const CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

/** A license code. A screen's pairing code is shorter. */
const LICENSE_CODE_LENGTH = 12;

type Agent = ReturnType<typeof createAgent>;
type Fleet = ReturnType<typeof createFleet>;
type Media = ReturnType<typeof createMediaCache>;
type Wifi = ReturnType<typeof createWifi>;
type ServedFile = { path: string; size: number; contentType: string };

export function createLocalServer(
  agent: Agent,
  media: Media,
  pageDir: string,
  fleet: Fleet,
  wifi: Wifi,
) {
  const root = resolve(pageDir);

  /** Otherwise the screen waits, and shows as not heard from, until the next timed check-in. */
  function checkNow(): void {
    fleet.checkInOnce().catch((err) => console.error("Reporting to LyneSign failed.", err));
    agent.syncOnce().catch((err) => console.error("Checking in failed.", err));
    agent.heartbeatOnce().catch((err) => console.error("Sending the heartbeat failed.", err));
  }

  async function joinNetwork(res: ServerResponse, body: Record<string, unknown> | null) {
    const { ssid, password } = body ?? {};
    if (typeof ssid !== "string" || typeof password !== "string") {
      return sendError(res, 400, "Choose a network and enter its password.");
    }
    const result = await wifi.connect(ssid, password);
    if ("error" in result) return sendJson(res, 400, result);
    checkNow();
    sendJson(res, 200, result);
  }

  async function pair(res: ServerResponse, body: Record<string, unknown> | null) {
    const { serverUrl, pairingCode } = body ?? {};
    if (typeof serverUrl !== "string" || typeof pairingCode !== "string") {
      return sendError(res, 400, "Enter the server address and the pairing code.");
    }

    const license = normalizeCode(pairingCode).length === LICENSE_CODE_LENGTH;
    let result;
    try {
      result = license
        ? await fleet.enrol(serverUrl, pairingCode)
        : await fleet.pair(serverUrl, pairingCode);
    } catch (err) {
      console.error(`Saving the ${license ? "license" : "pairing"} failed.`, err);
      // The server has accepted the code, so it cannot be used again.
      return sendError(
        res,
        500,
        license
          ? "The license could not be saved on this player. Create a new license code."
          : "The pairing could not be saved on this player. Create a new pairing code.",
      );
    }
    if ("error" in result) {
      const conflict = result.error === ALREADY_PAIRED || result.error === MANAGED;
      return sendJson(res, conflict ? 409 : 400, result);
    }

    checkNow();
    sendJson(res, 200, result);
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!LOCAL_HOST.test(req.headers.host ?? "")) {
      return sendError(res, 403, "This address is not served.");
    }
    // Not normalized: every part below refuses a path that steps outside.
    const path = req.url!.split("?", 1)[0];

    if (req.method === "POST") {
      if (req.headers["x-lynesign-player"] === undefined) {
        return sendError(res, 403, "This request is not allowed.");
      }
      if (path === "/pair") return pair(res, await readObject(req));
      if (path === "/wifi") return joinNetwork(res, await readObject(req));
      if (path === "/aired") {
        const report = await readObject(req);
        if (report === null) return sendError(res, 400, "The report is not valid.");
        // The agent checks the fields.
        await agent.aired(report as AiredReport);
        res.writeHead(204).end();
        return;
      }
      return notFound(res);
    }

    if (req.method !== "GET" && req.method !== "HEAD") return notFound(res);
    if (path === "/state") {
      // Only the page sends this header. The kiosk and install scripts ask too.
      const showing = req.headers["x-lynesign-showing"];
      if (showing === "content" || showing === "idle") agent.pagePolled(showing);
      return sendJson(res, 200, fleet.state());
    }
    if (path === "/networks") return sendJson(res, 200, { networks: await wifi.networks() });
    // Read by the kiosk script, which reopens a browser whose page has gone silent.
    if (path === "/page-alive") return sendJson(res, 200, { alive: agent.pageAlive() });
    // Read by the kiosk script, which turns the picture and the TV off and on.
    if (path === "/power") return sendJson(res, 200, { power: agent.power() });

    const file = path.startsWith("/media/")
      ? await mediaFile(media, path.slice("/media/".length))
      : await pageFile(root, path);
    if (file === null) return notFound(res);
    await sendFile(req, res, file);
  }

  return createServer((req, res) => {
    for (const [name, value] of Object.entries(SAFETY_HEADERS)) res.setHeader(name, value);
    handle(req, res).catch((err) => {
      console.error("A request failed.", err);
      if (res.headersSent) res.destroy();
      else sendError(res, 500, "The player could not complete the request.");
    });
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

function sendError(res: ServerResponse, status: number, error: string): void {
  sendJson(res, status, { error });
}

function notFound(res: ServerResponse): void {
  sendError(res, 404, "Not found.");
}

/** The body as a JSON object, or null when it is not one or is too large. */
async function readObject(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  // Read to the end even when too large, so that the answer still arrives.
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk as Buffer);
  }
  if (size > MAX_BODY_BYTES) return null;
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString());
    return typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function mediaFile(media: Media, id: string): Promise<ServedFile | null> {
  try {
    return await media.open(id);
  } catch (err) {
    // A bad id, or a card that cannot be read.
    console.error("Reading a media file failed.", err);
    return null;
  }
}

/** A file of the player page, or null when the path does not name one inside it. */
async function pageFile(root: string, path: string): Promise<ServedFile | null> {
  try {
    const file = resolve(root, `.${decodeURIComponent(path === "/" ? "/index.html" : path)}`);
    if (!file.startsWith(root + sep)) return null;
    const info = await stat(file);
    if (!info.isFile()) return null;
    const contentType = CONTENT_TYPES[extname(file)] ?? "application/octet-stream";
    return { path: file, size: info.size, contentType };
  } catch {
    return null; // no such file, or not a path at all
  }
}

/**
 * The bytes a Range header asks for. Null means the whole file, which is also
 * the answer to several ranges or a header that cannot be understood.
 */
function byteRange(header: string | undefined, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match) return null;
  const [, first, last] = match;
  if (first === "") {
    if (last === "") return null;
    const length = Math.min(Number(last), size);
    return length === 0 ? "unsatisfiable" : { start: size - length, end: size - 1 };
  }
  const start = Number(first);
  const end = last === "" ? Infinity : Number(last);
  if (end < start) return null;
  if (start >= size) return "unsatisfiable";
  return { start, end: Math.min(end, size - 1) };
}

async function sendFile(req: IncomingMessage, res: ServerResponse, file: ServedFile) {
  const range = byteRange(req.headers.range, file.size);
  if (range === "unsatisfiable") {
    res.writeHead(416, { "content-range": `bytes */${file.size}` }).end();
    return;
  }

  const { start, end } = range ?? { start: 0, end: file.size - 1 };
  const status = range ? 206 : 200;
  const headers: Record<string, string | number> = {
    "content-type": file.contentType,
    "content-length": end - start + 1,
    "accept-ranges": "bytes",
  };
  if (range) headers["content-range"] = `bytes ${start}-${end}/${file.size}`;
  if (req.method === "HEAD" || file.size === 0) {
    res.writeHead(status, headers).end();
    return;
  }

  // Opened before the headers go out: the file can have been deleted by now.
  const handle = await open(file.path, "r").catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") throw err;
    return null;
  });
  if (handle === null) return notFound(res);
  if (res.destroyed) return handle.close();
  res.writeHead(status, headers);
  // Closes the file at the end, and also when the client goes away first, which
  // a video element does all the time.
  pipeline(handle.createReadStream({ start, end }), res, (err) => {
    if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE") {
      console.error("Sending a file failed.", err);
    }
  });
}
