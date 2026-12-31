import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Network, PlayerState } from "../shared/protocol";
import { App } from "./app";

const PASSWORD = "correct horse battery";
const SERIAL = "10000000abcdef01";

/** What the local agent answers. A test changes it as it goes. */
let agent: {
  state: PlayerState;
  networks: Network[];
  /** The message of a refused join, or null to accept it. */
  wifi: string | null;
  /** Holds the answer to a join until it settles. */
  joining?: Promise<void>;
};
let requests: { path: string; init?: RequestInit }[];

const unpaired = (connected: boolean, serverUrl = "https://built.test"): PlayerState => ({
  status: "unpaired",
  serverUrl,
  serial: SERIAL,
  connected,
});

const waiting = (
  over: { connected?: boolean; refused?: boolean; online?: boolean } = {},
): PlayerState => ({
  status: "waiting",
  serial: SERIAL,
  connected: true,
  refused: false,
  online: true,
  ...over,
});

const playing = (online: boolean): PlayerState => ({
  status: "ready",
  online,
  contentKey: "k1",
  content: {
    kind: "playlist",
    items: [
      {
        id: "a",
        mediaAssetId: "asset-a",
        kind: "IMAGE",
        url: "/media/a",
        durationSeconds: 10,
        mimeType: null,
        width: null,
        height: null,
      },
    ],
  },
  breaks: null,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  requests = [];
  agent = {
    state: unpaired(false),
    networks: [
      { ssid: "Shop", signal: 80 },
      { ssid: "Cafe", signal: 40 },
    ],
    wifi: null,
  };
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    requests.push({ path, init });
    if (path === "/wifi") await agent.joining;
    const [status, body] =
      path === "/state"
        ? [200, agent.state]
        : path === "/networks"
          ? [200, { networks: agent.networks }]
          : path === "/wifi" && agent.wifi !== null
            ? [400, { error: agent.wifi }]
            : [200, { ok: true }];
    const text = JSON.stringify(body);
    return {
      ok: status === 200,
      status,
      text: async () => text,
      json: async () => JSON.parse(text),
    };
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function open(state: PlayerState) {
  agent.state = state;
  const view = render(<App />);
  await advance(0);
  return view;
}

/** The agent answers another state, and the page has polled it. */
async function now(state: PlayerState) {
  agent.state = state;
  await advance(2000);
}

const posted = (path: string) =>
  requests
    .filter((request) => request.path === path)
    .map((request) => ({
      headers: new Headers(request.init?.headers),
      body: request.init?.body ? JSON.parse(request.init.body as string) : null,
    }));

type View = Awaited<ReturnType<typeof open>>;
const network = (view: View) => view.queryByLabelText("Wi-Fi network") as HTMLSelectElement | null;
const password = (view: View) => view.queryByLabelText("Wi-Fi password") as HTMLInputElement | null;
const code = (view: View) =>
  view.queryByLabelText("License code or screen pairing code") as HTMLInputElement | null;

async function connect(view: View, typed: string) {
  fireEvent.change(password(view)!, { target: { value: typed } });
  fireEvent.click(view.getByRole("button", { name: "Connect" }));
  await advance(0);
}

async function press(key: string) {
  fireEvent.keyDown(document.body, { key });
  await advance(0);
}

/** Presses a key and answers whether what the browser does with it was left to happen. */
async function keyIsLeftAlone(target: Element, key: string) {
  const left = fireEvent.keyDown(target, { key });
  await advance(0);
  return left;
}

const another = (view: View) => view.queryByRole("button", { name: "Choose another network" });
const back = (view: View) => view.queryByRole("button", { name: "Back" });

async function click(button: HTMLElement) {
  fireEvent.click(button);
  await advance(0);
}

describe("a Pi that is not paired", () => {
  it("asks for the Wi-Fi while it has no network, then for the code", async () => {
    const view = await open(unpaired(false));

    expect([...network(view)!.options].map((option) => option.value)).toEqual(["Shop", "Cafe"]);
    // Ready for the keyboard.
    expect(document.activeElement).toBe(network(view));
    expect(code(view)).toBeNull();
    expect(view.getByText(`Serial number: ${SERIAL}`)).toBeDefined();

    fireEvent.change(network(view)!, { target: { value: "Cafe" } });
    await connect(view, PASSWORD);

    const [request] = posted("/wifi");
    expect(request.headers.get("x-lynesign-player")).toBe("1");
    expect(request.body).toEqual({ ssid: "Cafe", password: PASSWORD });

    await now(unpaired(true));
    expect(network(view)).toBeNull();
    expect(code(view)).not.toBeNull();
  });

  it("goes straight to the code with a network, such as a cable", async () => {
    const view = await open(unpaired(true));

    expect(code(view)).not.toBeNull();
    expect((view.getByLabelText("Server address") as HTMLInputElement).value).toBe(
      "https://built.test",
    );
    expect(network(view)).toBeNull();
    expect(posted("/networks")).toEqual([]);
  });

  it("focuses the code when the server address is filled in", async () => {
    const view = await open(unpaired(true));

    expect(document.activeElement).toBe(code(view));
  });

  it("focuses the server address when it is empty", async () => {
    const view = await open(unpaired(true, ""));

    expect(document.activeElement).toBe(view.getByLabelText("Server address"));
  });

  it("focuses the code after the Wi-Fi, so that it is not typed into the address", async () => {
    const view = await open(unpaired(false));
    await connect(view, PASSWORD);

    await now(unpaired(true));

    expect(document.activeElement).toBe(code(view));
  });

  it("can choose another network from the code form, and go back", async () => {
    const view = await open(unpaired(true));
    expect(another(view)).toHaveProperty("type", "button");

    await click(another(view)!);
    expect(network(view)).not.toBeNull();
    expect(code(view)).toBeNull();
    expect(document.activeElement).toBe(network(view));

    await click(back(view)!);
    expect(network(view)).toBeNull();
    expect(code(view)).not.toBeNull();

    await click(another(view)!);
    await press("Escape");
    expect(network(view)).toBeNull();

    await click(another(view)!);
    await connect(view, PASSWORD);
    expect(network(view)).toBeNull();
    expect(code(view)).not.toBeNull();
  });

  it("does not open the Wi-Fi form for a key press on the code form", async () => {
    const view = await open(unpaired(true));

    await press("a");

    expect(network(view)).toBeNull();
  });

  it("keeps the chosen network form while the old network drops and returns", async () => {
    agent.wifi = "That password did not work.";
    const view = await open(unpaired(true));
    await click(another(view)!);
    await connect(view, "wrong password");

    await now(unpaired(false));
    // There is nothing to go back to.
    expect(back(view)).toBeNull();
    await now(unpaired(true));

    expect(password(view)!.value).toBe("wrong password");
    expect(view.getByRole("alert").textContent).toBe("That password did not work.");
    expect(back(view)).not.toBeNull();
  });

  it("leaves the Wi-Fi form up however long nobody types", async () => {
    const view = await open(unpaired(false));

    await advance(10 * 60_000);

    expect(network(view)).not.toBeNull();
    expect(view.queryByText("Press Escape to go back")).toBeNull();
  });

  it("offers no way back while there is no network", async () => {
    const view = await open(unpaired(false));

    expect(back(view)).toBeNull();
  });

  it("keeps the form and what was typed after a wrong password", async () => {
    agent.wifi = "That password did not work.";
    const view = await open(unpaired(false));

    await connect(view, "wrong password");
    await advance(4000);

    expect(view.getByRole("alert").textContent).toBe("That password did not work.");
    expect(password(view)!.value).toBe("wrong password");
    expect(view.getByRole("button", { name: "Connect" })).toHaveProperty("disabled", false);
  });

  it("goes from the list to the password with Enter", async () => {
    const view = await open(unpaired(false));

    fireEvent.keyDown(network(view)!, { key: "Enter" });

    expect(document.activeElement).toBe(password(view));
  });

  it("looks again, and does not move the choice under the person", async () => {
    agent.networks = [];
    const view = await open(unpaired(false));
    expect(view.getByText("Looking for networks...")).toBeDefined();

    agent.networks = [{ ssid: "Cafe", signal: 40 }];
    await advance(10_000);
    // A stronger one turns up after the password has been started.
    agent.networks = [
      { ssid: "Neighbour", signal: 90 },
      { ssid: "Cafe", signal: 40 },
    ];
    await advance(10_000);

    expect([...network(view)!.options].map((option) => option.value)).toEqual([
      "Cafe",
      "Neighbour",
    ]);
    await connect(view, PASSWORD);
    expect(posted("/wifi")[0].body).toEqual({ ssid: "Cafe", password: PASSWORD });
  });
});

describe("an enrolled Pi without a screen", () => {
  it("offers no code field while LyneSign has not refused its key", async () => {
    const view = await open(waiting());

    expect(view.getByText("Waiting to be set up")).toBeDefined();
    expect(code(view)).toBeNull();
    expect(view.queryByLabelText("License code")).toBeNull();
  });

  it("takes a new license code once its key is refused", async () => {
    const view = await open(waiting());

    await now(waiting({ refused: true }));

    const field = view.getByLabelText("License code") as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    expect(view.getByText("LyneSign no longer accepts this player.")).toBeDefined();
    expect(view.queryByLabelText("Server address")).toBeNull();
    expect(view.getByText(`Serial number: ${SERIAL}`)).toBeDefined();

    fireEvent.change(field, { target: { value: "abcd-efgh-jklm" } });
    fireEvent.click(view.getByRole("button", { name: "Pair" }));
    await advance(0);

    // The agent knows the server it is enrolled with.
    expect(posted("/pair")[0].body).toEqual({ serverUrl: "", pairingCode: "ABCD-EFGH-JKLM" });
  });

  it("can choose another network from the waiting screen, and go back", async () => {
    const view = await open(waiting());
    // Enter is all it takes.
    expect(document.activeElement).toBe(another(view));

    await click(another(view)!);
    expect(network(view)).not.toBeNull();

    await click(back(view)!);
    expect(view.getByText("Waiting to be set up")).toBeDefined();

    await click(another(view)!);
    await press("Escape");
    expect(view.getByText("Waiting to be set up")).toBeDefined();
  });

  it("opens the Wi-Fi form with a key that goes no further", async () => {
    const view = await open(waiting({ online: false }));

    // Enter would otherwise go on to the new form and send it.
    expect(await keyIsLeftAlone(document.body, "Enter")).toBe(false);
    expect(network(view)).not.toBeNull();
    // What is typed in the form is left alone.
    expect(await keyIsLeftAlone(password(view)!, "a")).toBe(true);
    expect(await keyIsLeftAlone(password(view)!, "Enter")).toBe(true);
  });

  it("opens the Wi-Fi form for a key press only while LyneSign is not reached", async () => {
    const view = await open(waiting());

    await press("a");
    expect(network(view)).toBeNull();

    await now(waiting({ online: false }));
    expect(network(view)).toBeNull();
    await press("a");
    expect(network(view)).not.toBeNull();

    // Reached again: it stays while the person is at it.
    await now(waiting());
    expect(network(view)).not.toBeNull();

    await press("Escape");
    expect(view.getByText("Waiting to be set up")).toBeDefined();
    await press("Escape");
    expect(network(view)).toBeNull();
  });

  it("can choose another network where the new license code is asked for", async () => {
    const view = await open(waiting({ refused: true, online: false }));

    await press("a");
    expect(network(view)).toBeNull();
    await click(another(view)!);
    expect(network(view)).not.toBeNull();
    await click(back(view)!);

    expect(view.getByLabelText("License code")).toBeDefined();
  });

  it("asks for the Wi-Fi while it has no network", async () => {
    const view = await open(waiting({ connected: false, refused: true }));

    expect(network(view)).not.toBeNull();
    expect(view.queryByLabelText("License code")).toBeNull();
  });
});

describe("a Pi that is playing", () => {
  const picture = (view: View) => view.container.querySelector("img");

  it("shows the Wi-Fi form only for a key press while offline", async () => {
    const view = await open(playing(true));

    await press("a");
    expect(network(view)).toBeNull();

    await now(playing(false));
    expect(network(view)).toBeNull();
    const shown = picture(view);

    await press("a");
    expect(network(view)).not.toBeNull();
    // Escape is its way back.
    expect(back(view)).toBeNull();
    // Over the content, which plays on.
    expect(picture(view)).toBe(shown);

    await press("Escape");
    expect(network(view)).toBeNull();
    await press("Escape");
    expect(network(view)).toBeNull();
  });

  it("takes the form away when it is back online, and does not bring it back", async () => {
    const view = await open(playing(false));
    await press("Enter");
    expect(network(view)).not.toBeNull();

    await now(playing(true));
    expect(network(view)).toBeNull();

    await now(playing(false));
    expect(network(view)).toBeNull();
  });

  it("opens the form with a key that goes no further", async () => {
    const view = await open(playing(false));

    expect(await keyIsLeftAlone(document.body, "Enter")).toBe(false);
    expect(network(view)).not.toBeNull();
    expect(await keyIsLeftAlone(password(view)!, "a")).toBe(true);
    expect(await keyIsLeftAlone(password(view)!, "Enter")).toBe(true);
  });

  it("closes the form after 2 minutes with no key, having said how to close it", async () => {
    const view = await open(playing(false));
    await press("a");
    expect(view.getByText("Press Escape to go back")).toBeDefined();

    await advance(110_000);
    // Someone is there: the 2 minutes start again.
    await press("b");
    await advance(110_000);
    expect(network(view)).not.toBeNull();

    await advance(10_000);
    expect(network(view)).toBeNull();
    expect(picture(view)).not.toBeNull();
  });

  it("does not close the form while it is joining", async () => {
    let answer = () => {};
    agent.joining = new Promise<void>((resolve) => (answer = resolve));
    agent.wifi = "That password did not work.";
    const view = await open(playing(false));
    await press("a");
    await connect(view, "wrong password");

    await advance(3 * 60_000);
    expect(network(view)).not.toBeNull();

    await act(async () => answer());
    await advance(110_000);
    expect(view.getByRole("alert").textContent).toBe("That password did not work.");
    await advance(10_000);
    expect(network(view)).toBeNull();
  });

  it("takes the form away once the network is joined", async () => {
    const view = await open(playing(false));
    await press("Enter");

    await connect(view, PASSWORD);

    expect(network(view)).toBeNull();
    expect(picture(view)).not.toBeNull();
  });
});
