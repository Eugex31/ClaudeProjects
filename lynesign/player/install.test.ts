// install.sh is never run here: it needs a Pi and root. Its syntax is checked,
// and the functions that can do harm are taken out of it and run alone, with the
// system's commands replaced.

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createLocalServer } from "./agent/local-server";

const SCRIPT = readFileSync(fileURLToPath(new URL("./install.sh", import.meta.url)), "utf8");
/** On Windows a bare `bash` can be the one of WSL. */
const GIT_BASH = join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "bash.exe");
const BASH = process.platform === "win32" && existsSync(GIT_BASH) ? GIT_BASH : "bash";

/** A function of install.sh, as it is written there. */
function shellFunction(name: string): string {
  const found = new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}$`, "m").exec(SCRIPT);
  if (!found) throw new Error(`install.sh has no function ${name}.`);
  return found[0];
}

const quoted = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
const forward = (path: string) => path.replaceAll("\\", "/");

/** Hands a script to bash on its standard input. */
function feed(script: string, ...options: string[]) {
  const child = spawn(BASH, [...options, "-s"]);
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk: Buffer) => (out += chunk));
  child.stderr.on("data", (chunk: Buffer) => (err += chunk));
  child.stdin.end(script);
  return new Promise<{ status: number | null; out: string; err: string }>((done) =>
    child.on("close", (status) => done({ status, out, err })),
  );
}

/** Runs shell code with the script's own settings and `fail`. */
const bash = (code: string) => feed(`set -euo pipefail\n${shellFunction("fail")}\n${code}\n`);

describe("install.sh", () => {
  it("has no syntax error", async () => {
    expect(await feed(SCRIPT, "-n")).toMatchObject({ status: 0, err: "" });
  });
});

describe("the arguments", () => {
  const parse = (...args: string[]) =>
    bash(
      `USAGE="Usage"\n${shellFunction("parse_arguments")}\n` +
        `parse_arguments ${args.map(quoted).join(" ")}\necho "$CODE|$SHIP"`,
    );

  it.each([
    [[], "|0"],
    [["ABCD-EFGH-JKLM"], "ABCDEFGHJKLM|0"],
    [["--ship"], "|1"],
    [["abcd-efgh-jklm", "--ship"], "ABCDEFGHJKLM|1"],
    [["--ship", "ABCDEFGHJKLM"], "ABCDEFGHJKLM|1"],
  ])("reads %j", async (args, read) => {
    expect(await parse(...args)).toMatchObject({ status: 0, out: `${read}\n` });
  });

  it.each([
    [["--shp"]],
    [["ABCDEFGH"]], // a screen's pairing code
    [["ABCD-EFGH-JKL0"]], // no zero in the alphabet
    [['ABCDEFGHJKLM"}']],
    [["ABCDEFGHJKLM", "ABCDEFGHJKLM"]],
    [[""]],
  ])("stops at %j", async (args) => {
    const result = await parse(...args);
    expect(result.status).toBe(1);
    expect(result.err).not.toBe("");
    expect(result.out).toBe("");
  });
});

describe("sending the license code", () => {
  const enrol = vi.fn();
  let server: Server;
  let url: string;

  beforeEach(async () => {
    enrol.mockReset().mockResolvedValue({ ok: true });
    const done = () => Promise.resolve();
    server = createLocalServer(
      { syncOnce: done, heartbeatOnce: done } as never,
      {} as never,
      tmpdir(),
      { enrol, checkInOnce: done } as never,
      {} as never,
    );
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => {
    server.closeAllConnections();
    server.close();
  });

  const send = (playerUrl: string) =>
    bash(
      `PLAYER_URL=${playerUrl}\nCODE=ABCDEFGHJKLM\n${shellFunction("send_code")}\n` +
        `send_code\necho "after"`,
    );

  it("asks the player to enrol, leaving the server address to it", async () => {
    const result = await send(url);

    expect(result).toMatchObject({ status: 0, err: "" });
    expect(result.out).toContain("after");
    expect(enrol.mock.calls).toEqual([["", "ABCDEFGHJKLM"]]);
  });

  it("stops with what the player says when the code is refused", async () => {
    enrol.mockResolvedValue({ error: "That license code was not recognized." });

    const result = await send(url);

    expect(result.status).toBe(1);
    expect(result.err).toContain("That license code was not recognized.");
    expect(result.out).not.toContain("after");
  });

  it("stops when the player does not answer", async () => {
    const result = await send("http://127.0.0.1:1");

    expect(result.status).toBe(1);
    expect(result.err).toContain("the player did not answer");
    expect(result.out).not.toContain("after");
  });
});

describe("turning SSH off", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "lynesign-ssh-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** As Raspberry Pi's documentation shows it. */
  const SIGNED_IN = [
    "Signed in: yes",
    "Subscribed to events: yes",
    "Screen sharing: allowed (0 sessions active)",
    "Remote shell: allowed (0 sessions active)",
  ].join("\n");

  /**
   * `connect` is what `rpi-connect status` prints and exits with, or null where
   * there is no such command. `active` is what systemctl says of SSH afterwards.
   */
  async function turnOff({
    connect = [SIGNED_IN, 0] as [string, number] | null,
    active = false,
  } = {}) {
    if (connect) {
      const [printed, status] = connect;
      await writeFile(
        join(dir, "rpi-connect"),
        `#!/bin/sh\necho "$* $XDG_RUNTIME_DIR" >asked\ncat <<'OUT'\n${printed}\nOUT\nexit ${status}\n`,
        { mode: 0o755 },
      );
    }
    return bash(
      `cd ${quoted(forward(dir))}\nPATH="$PWD:$PATH"\nDESKTOP_USER=pi\n` +
        // Connect belongs to the desktop user, so only that one may be asked.
        `runuser() { [ "$1 $2 $3" = "-u pi --" ] || return 9; shift 3; "$@"; }\n` +
        `id() { echo 1000; }\n` +
        `raspi-config() { echo "raspi-config $*"; }\n` +
        `systemctl() { return ${active ? 0 : 3}; }\n` +
        `${shellFunction("turn_ssh_off")}\nturn_ssh_off\necho "after"`,
    );
  }

  it("uses raspi-config, where 1 means off, once Connect is signed in", async () => {
    expect(await turnOff()).toMatchObject({
      status: 0,
      out: "raspi-config nonint do_ssh 1\nafter\n",
    });
    expect(await readFile(join(dir, "asked"), "utf8")).toBe("status /run/user/1000\n");
  });

  it.each([
    ["Connect is signed out", ["Signed in: no", 0]],
    ["Connect is off", ["Raspberry Pi Connect is not running, run rpi-connect on", 1]],
    ["Connect says nothing", ["", 0]],
    ["there is no rpi-connect command", null],
  ] as [string, [string, number] | null][])("leaves SSH on when %s", async (_label, connect) => {
    const result = await turnOff({ connect });

    expect(result.status).toBe(1);
    expect(result.err).toContain("SSH was not turned off");
    expect(result.out).toBe("");
  });

  it("stops when SSH is still running", async () => {
    const result = await turnOff({ active: true });
    expect(result.status).toBe(1);
    expect(result.err).toContain("SSH is still on");
  });

  it("is done only when asked, and after everything else", () => {
    const main = SCRIPT.slice(SCRIPT.indexOf("# --- Checks"));
    const [before, after, ...more] = main.split(/^ +turn_ssh_off$/m);

    expect(more).toHaveLength(0);
    expect(before).toMatch(/if \[ "\$SHIP" -eq 1 \]; then\n$/);
    expect(before).toMatch(/^\[ -z "\$CODE" \] \|\| send_code$/m);
    // Nothing that can fail is left to do.
    const rest = after.split("\n").filter((line) => !/^\s*($|#|echo |sync$|fi$)/.test(line));
    expect(rest).toEqual([]);
    expect(SCRIPT.match(/do_ssh/g)).toHaveLength(1);
  });
});

describe("the startup splash screen", () => {
  let dir: string;

  const put = (name: string, content: string) => writeFile(join(dir, name), content);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "lynesign-splash-"));
    await mkdir(join(dir, "src", "splash"), { recursive: true });
    await mkdir(join(dir, "state"));
    await put("src/splash/lynesign.script", "one");
    await put("src/splash/splash.png", "picture");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** `rebuild` is whether the initrd can be rebuilt. */
  const setUp = ({ rebuild = true } = {}) =>
    bash(
      `cd ${quoted(forward(dir))}\nSRC=src\nSTATE_DIR=state\nTHEME=theme\n` +
        `raspi-config() { echo "raspi-config $*"; }\n` +
        // With no argument it prints the default theme.
        `plymouth-set-default-theme() {\n` +
        `  [ $# -gt 0 ] || { cat default 2>/dev/null || echo pix; return; }\n` +
        `  echo lynesign >default\n  echo "plymouth $*"\n  return ${rebuild ? 0 : 1}\n}\n` +
        `sync() { :; }\n` +
        `${shellFunction("put")}\n${shellFunction("setup_splash")}\nsetup_splash`,
    );

  const REBUILT = "plymouth --rebuild-initrd lynesign\n";

  it("is set on a first install", async () => {
    const result = await setUp();

    expect(result).toMatchObject({ status: 0, err: "" });
    expect(result.out).toContain("raspi-config nonint do_boot_splash 0\n");
    expect(result.out).toContain(REBUILT);
    expect(await readFile(join(dir, "theme", "lynesign.script"), "utf8")).toBe("one");
  });

  it("is left alone when the theme files have not changed", async () => {
    await setUp();

    expect(await setUp()).toMatchObject({ status: 0, out: "", err: "" });
  });

  it("is rebuilt when a theme file changes", async () => {
    await setUp();
    await put("src/splash/splash.png", "another picture");

    expect((await setUp()).out).toContain(REBUILT);
    expect(await readFile(join(dir, "theme", "splash.png"), "utf8")).toBe("another picture");
  });

  it("is set again when another theme has become the default", async () => {
    await setUp();
    await put("default", "pix\n");

    expect((await setUp()).out).toContain(REBUILT);
  });

  it("is rebuilt again after a rebuild that did not finish", async () => {
    await setUp();
    await put("src/splash/lynesign.script", "two");

    const failed = await setUp({ rebuild: false });
    expect(failed.status).toBe(0);
    expect(failed.err).toContain("could not be set");

    // Even back at the files of the last rebuild that did finish.
    await put("src/splash/lynesign.script", "one");
    expect((await setUp()).out).toContain(REBUILT);
  });

  it("is set only on a system that has one", () => {
    expect(SCRIPT).toMatch(/plymouth-set-default-theme >\/dev\/null; then\n  setup_splash\n/);
  });
});

describe("updates by themselves", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "lynesign-install-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const setUp = () =>
    bash(
      `APP_DIR=${quoted(forward(dir))}\nUNITS="$APP_DIR"\nAPT_DIR="$APP_DIR"\n` +
        `systemctl() { :; }\ndpkg-query() { echo "install ok installed"; }\n` +
        // Git Bash cannot flush one file on Windows.
        `sync() { :; }\n` +
        `${shellFunction("put")}\n${shellFunction("setup_updates")}\nsetup_updates`,
    );

  const written = (name: string) => readFile(join(dir, name), "utf8");

  it("takes Debian's security updates only, and restarts at 03:00", async () => {
    expect(await setUp()).toMatchObject({ status: 0, err: "" });

    const apt = await written("52lynesign-upgrades");
    expect(apt).toContain("#clear Unattended-Upgrade::Origins-Pattern;");
    const origins = apt.split("\n").filter((line) => line.includes("origin="));
    expect(origins).toHaveLength(2);
    for (const origin of origins) expect(origin).toContain("label=Debian-Security");
    expect(apt).toContain('APT::Periodic::Unattended-Upgrade "1";');
    expect(apt).toContain('Unattended-Upgrade::Automatic-Reboot "true";');
    expect(apt).toContain('Unattended-Upgrade::Automatic-Reboot-Time "03:00";');
  });

  it("leaves the kernel and the firmware alone", async () => {
    await setUp();

    const apt = await written("52lynesign-upgrades");
    const list = /Package-Blacklist \{([^}]*)\}/.exec(apt)![1];
    const patterns = [...list.matchAll(/"([^"]+)"/g)].map(([, p]) => new RegExp(`^(?:${p})`));
    const kept = (name: string) => patterns.some((pattern) => pattern.test(name));
    for (const name of [
      "linux-image-6.12.0-rpi-v8",
      "linux-image-rpi-2712",
      "raspi-firmware",
      "firmware-brcm80211",
      "rpi-eeprom",
      "raspberrypi-kernel",
      "raspberrypi-bootloader",
    ]) {
      expect(kept(name), name).toBe(true);
    }
    for (const name of ["chromium", "libssl3t64", "openssh-server"]) {
      expect(kept(name), name).toBe(false);
    }
  });

  it("updates Chromium at night, and never to catch up in the day", async () => {
    await setUp();

    const timer = await written("lynesign-chromium.timer");
    expect(timer).toContain("OnCalendar=*-*-* 04:30");
    expect(timer).not.toContain("Persistent");
    expect(await written("lynesign-chromium.service")).toContain("chromium-update.sh chromium\n");
  });

  /** Runs the nightly script, with apt installing `after` in place of 1.0. */
  const update = (after: string, dpkgExits = 0) =>
    bash(
      `cd ${quoted(forward(dir))}\necho 1.0 >installed\n` +
        `dpkg() { echo "dpkg $*"; return ${dpkgExits}; }\n` +
        `dpkg-query() { cat installed; }\n` +
        `apt-get() { echo "apt-get $*"; case "$*" in *--only-upgrade*) echo ${after} >installed ;; esac; }\n` +
        `pkill() { echo "pkill $*"; }\n` +
        `set -- chromium\n. ./chromium-update.sh`,
    );

  it("finishes a dpkg that was cut off first, and removes no package", async () => {
    await setUp();

    const run = await update("2.0");

    expect(run.out.split("\n")[0]).toBe("dpkg --force-confold --configure -a");
    expect(run.out).toContain("install -y --no-remove --only-upgrade chromium\n");
  });

  // Another apt can hold the lock, which apt-get waits for and dpkg does not.
  it("goes on to the update when dpkg cannot run", async () => {
    await setUp();

    const run = await update("2.0", 2);

    expect(run.status).toBe(0);
    expect(run.out).toContain("--only-upgrade chromium\n");
  });

  it("restarts the browser only when it was replaced", async () => {
    await setUp();

    const replaced = await update("2.0");
    expect(replaced.status).toBe(0);
    expect(replaced.out).toContain("--only-upgrade chromium\n");
    expect(replaced.out).toContain("pkill -f user-data-dir=.*lynesign-kiosk\n");

    const same = await update("1.0");
    expect(same.status).toBe(0);
    expect(same.out).not.toContain("pkill");
  });
});
