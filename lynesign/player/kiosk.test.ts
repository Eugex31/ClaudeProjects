// kiosk.sh needs a desktop, so only its handling of sleep is run here, with the
// Pi's commands and the TV replaced.

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = readFileSync(fileURLToPath(new URL("./kiosk.sh", import.meta.url)), "utf8");
/** The Pi runs the script with dash, which ends where bash carries on. */
const GIT_TOOLS = join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "usr", "bin");
const WINDOWS = process.platform === "win32";
const SHELL = WINDOWS ? join(GIT_TOOLS, "dash.exe") : "sh";
const PATH = WINDOWS ? `${GIT_TOOLS};${process.env.PATH}` : process.env.PATH;

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "lynesign-kiosk-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function shellFunction(name: string): string {
  const found = new RegExp(`^${name}\\(\\) \\{\\r?\\n[\\s\\S]*?\\r?\\n\\}`, "m").exec(SCRIPT);
  if (!found) throw new Error(`kiosk.sh has no function ${name}.`);
  return found[0].replaceAll("\r", "");
}

type Tv = {
  /** `none` answers nothing over HDMI-CEC, `deaf` answers and does not obey. */
  kind?: "good" | "deaf" | "none";
  /** What the adapter gives as its address. */
  address?: string;
  /** What it says its power is, to begin with. */
  power?: "on" | "standby";
  /** Where the script keeps what it must not forget, under the test's folder. */
  keep?: string;
};

/**
 * One start of the script: what the screen and the TV are told as the player
 * answers one thing after another. What it keeps on the card stays for the next.
 */
function told(answers: string[], { kind = "good", address = "1.0.0.0", power = "on", keep = "asleep" }: Tv = {}) {
  const script = [
    `URL=http://player CEC=/dev/null ASLEEP='${dir.replaceAll("\\", "/")}/${keep}'`,
    `KIND=${kind} ADDRESS=${address} TV=${power}`,
    'curl() { echo "$ANSWER"; }',
    'wlopm() { echo "picture ${1#--}"; }',
    // A shell function cannot have a hyphen, so the script's calls are renamed.
    "cec_ctl() { shift 2; case \"$*\" in",
    '  *--give-device-power-status) [ "$KIND" = none ] || echo "    pwr-state: $TV (0x00)" ;;',
    "  *--to*)",
    '    echo "tv $3" >&3',
    '    [ "$KIND" = good ] || return 0',
    '    case "$3" in --standby) TV=standby ;; --image-view-on) TV=on ;; esac ;;',
    '  "") echo "  Physical Address           : $ADDRESS" ;;',
    "esac; }",
    ...["tv_says", "tv_answers", "tv_sleep", "tv_wake", "power_start", "follow_power"].map(
      (name) => shellFunction(name).replaceAll("cec-ctl ", "cec_ctl "),
    ),
    "exec 3>&1",
    "power_start",
    ...answers.map((power) =>
      power === "" ? "ANSWER= ; follow_power" : `ANSWER='{"power":"${power}"}'; follow_power`,
    ),
  ].join("\n");

  return new Promise<string[]>((done, fail) => {
    const child = spawn(SHELL, ["-s"], { env: { ...process.env, PATH } });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => (out += chunk));
    child.stderr.on("data", (chunk: Buffer) => (err += chunk));
    child.on("close", (status) =>
      status === 0 && err === ""
        ? done(out.split("\n").filter(Boolean))
        : fail(new Error(`sh ${status}: ${err}`)),
    );
    child.stdin.end(script);
  });
}

const count = (lines: string[], line: string) => lines.filter((other) => other === line).length;

const OFF = ["picture off", "tv --standby"];
const ON = ["picture on", "tv --image-view-on", "tv --active-source"];

describe("kiosk.sh", () => {
  it("puts the TV in standby once, keeping the picture off, and wakes it", async () => {
    expect(await told(["sleep", "sleep", "wake"])).toEqual([...OFF, "picture off", ...ON]);
  });

  // A TV says it is on before it has finished starting, and drops what it is asked.
  it("keeps asking a woken TV for this input for about a minute, then leaves it", async () => {
    const lines = await told(Array(20).fill("wake"));
    expect(count(lines, "tv --active-source")).toBe(12);
  });

  it("wakes the TV at a start during working hours", async () => {
    expect(await told(["wake"])).toEqual(ON);
  });

  it("leaves a screen with no hours alone", async () => {
    expect(await told(["on", "on"])).toEqual([]);
  });

  it("turns a sleeping screen on when its hours go, or the time is not known", async () => {
    expect(await told(["sleep", "on"])).toEqual([...OFF, ...ON]);
  });

  it("changes nothing while the player does not answer", async () => {
    expect(await told(["sleep", "", "sleep"])).toEqual([...OFF, "picture off"]);
  });

  it("wakes the TV after a restart during the night, not knowing the time", async () => {
    await told(["sleep"]);
    expect(await told(["on"])).toEqual(ON);
  });

  it("puts it to sleep again after a restart during the night", async () => {
    await told(["sleep"]);
    expect(await told(["sleep"])).toEqual(OFF);
  });

  it("forgets the night once the TV is awake", async () => {
    await told(["sleep", "wake"]);
    expect(await told(["on"])).toEqual([]);
  });

  it("asks a TV that does not obey again, but not for ever", async () => {
    const lines = await told(Array(20).fill("wake"), { kind: "deaf", power: "standby" });
    expect(count(lines, "tv --image-view-on")).toBeGreaterThan(1);
    expect(count(lines, "tv --image-view-on")).toBeLessThanOrEqual(12);

    const night = await told(Array(20).fill("sleep"), { kind: "deaf" });
    expect(count(night, "tv --standby")).toBeGreaterThan(1);
    expect(count(night, "tv --standby")).toBeLessThanOrEqual(12);
  });

  // It could switch itself off without a signal, and nothing would wake it.
  it("keeps the picture of a TV that cannot be told anything", async () => {
    expect(await told(["sleep", "sleep"], { kind: "none" })).toEqual([]);
  });

  // It can say its power and still have its remote control over HDMI turned off.
  it("gives the picture back to a TV that answers and will not sleep", async () => {
    const lines = await told(Array(20).fill("sleep"), { kind: "deaf" });
    expect(lines.at(-1)).toBe("picture on");
    expect(count(lines, "picture on")).toBe(1);
  });

  it("keeps the picture when it cannot note that the TV is going to sleep", async () => {
    const lines = await told(["sleep", "sleep", "wake"], { keep: "no/such/folder" });
    expect(lines).toEqual(ON);
  });

  it("asks the TV for this input only with an address that can be read", async () => {
    const lines = await told(["wake", "wake"], { address: "f.f.f.f" });
    expect(count(lines, "tv --image-view-on")).toBe(2);
    expect(lines).not.toContain("tv --active-source");
  });

  it("asks every few seconds while the browser runs", () => {
    expect(SCRIPT).toMatch(/sleep 5\r?\n\s+follow_power/);
    expect(SCRIPT).toMatch(/^power_start\r?$/m);
  });
});
