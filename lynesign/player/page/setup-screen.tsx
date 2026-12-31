// Setting up a Pi where it stands, with a keyboard and nothing else: the Wi-Fi
// network and its password, then the license code. A Pi with a cable in skips
// the first. A network can join and still not reach LyneSign, so another one
// can always be chosen. When the Wi-Fi later changes, a key press brings it back.

import * as React from "react";

import type { Network, PlayerState } from "../shared/protocol";
import { BUTTON, CENTERED, FIELD, FORM, LABEL, PairForm, SECONDARY } from "./pair-form";

/** How often the list of networks is asked for again. */
const LOOK_AGAIN_MS = 10_000;
/** Longer than the agent takes to list them. */
const LIST_TIMEOUT_MS = 20_000;
/** Longer than the agent waits for the network to be joined. */
const JOIN_TIMEOUT_MS = 180_000;
/** How long the form stays over what plays with nobody typing or clicking. */
const IDLE_MS = 2 * 60_000;

/** What a Pi without a screen shows. */
export function SetupScreen({
  state,
}: {
  state: Exclude<PlayerState, { status: "ready" }>;
}): React.JSX.Element {
  // Another network is being chosen, by a Pi that has one.
  const [choosing, setChoosing] = React.useState(false);
  const choose = () => setChoosing(true);
  const back = () => setChoosing(false);
  // The waiting screen has nothing to type in, so there any key will do.
  const anyKey =
    state.status === "waiting" && !state.refused && state.connected && !state.online;

  React.useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (event.key === "Escape") setChoosing(false);
      else if (anyKey && !choosing) {
        // Or the same Enter goes on to the form it opens, and sends it.
        event.preventDefault();
        setChoosing(true);
      }
    };
    window.addEventListener("keydown", pressed);
    return () => window.removeEventListener("keydown", pressed);
  }, [anyKey, choosing]);

  // One place for both, so that what was typed outlives a network that drops.
  if (!state.connected || choosing) {
    return (
      <WifiForm
        serial={state.serial}
        onJoined={back}
        onBack={state.connected ? back : undefined}
      />
    );
  }
  if (state.status === "unpaired") {
    return (
      <PairForm serverUrl={state.serverUrl} serial={state.serial} onChooseNetwork={choose} />
    );
  }
  if (state.refused) {
    return <PairForm serverUrl={null} serial={state.serial} onChooseNetwork={choose} />;
  }
  return (
    <div style={CENTERED}>
      <p style={{ margin: 0, fontSize: 40 }}>Waiting to be set up</p>
      <p style={{ margin: "20px 0 0", fontSize: 24 }}>Serial number: {state.serial}</p>
      <button
        type="button"
        onClick={choose}
        autoFocus
        style={{ ...SECONDARY, ...FORM, marginTop: 48 }}
      >
        Choose another network
      </button>
    </div>
  );
}

/**
 * Whether the Wi-Fi form is over what plays, and how to close it. A key press
 * opens it while the Pi is offline and Escape closes it. Back online it closes,
 * and it takes another key press to open it again.
 */
export function useWifiKey(offline: boolean): [boolean, () => void] {
  const [open, setOpen] = React.useState(false);
  if (open && !offline) setOpen(false);

  React.useEffect(() => {
    if (!offline) return;
    const pressed = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
      else if (!open) {
        // Or the same Enter goes on to the form it opens, and sends it.
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", pressed);
    return () => window.removeEventListener("keydown", pressed);
  }, [offline, open]);

  return [open && offline, React.useCallback(() => setOpen(false), [])];
}

export function WifiForm({
  serial,
  onJoined,
  onBack,
  onIdle,
}: {
  serial?: string;
  onJoined?: () => void;
  /** Where there is something to go back to. Over what plays, Escape does it. */
  onBack?: () => void;
  /**
   * Given over what plays, where a stray key must not leave the form up: called
   * once nobody has typed or clicked for a while.
   */
  onIdle?: () => void;
}): React.JSX.Element {
  const names = useNetworks();
  const [chosen, setChosen] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const passwordRef = React.useRef<HTMLInputElement>(null);
  // The first one stays first, so this is what the list shows as chosen.
  const ssid = chosen || (names[0] ?? "");

  React.useEffect(() => {
    // Not while joining, which can take longer and has an answer to show.
    if (!onIdle || busy) return;
    let timer = window.setTimeout(onIdle, IDLE_MS);
    const used = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(onIdle, IDLE_MS);
    };
    window.addEventListener("keydown", used);
    window.addEventListener("pointerdown", used);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", used);
      window.removeEventListener("pointerdown", used);
    };
  }, [onIdle, busy]);

  async function join(event: React.FormEvent) {
    event.preventDefault();
    if (ssid === "") return setError("Choose a network.");

    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/wifi", {
        method: "POST",
        headers: { "content-type": "application/json", "x-lynesign-player": "1" },
        body: JSON.stringify({ ssid, password }),
        signal: AbortSignal.timeout(JOIN_TIMEOUT_MS),
      });
      if (res.ok) onJoined?.();
      else setError((await res.json()).error);
    } catch {
      setError("The player did not answer. Try again.");
    }
    setBusy(false);
  }

  return (
    <div style={CENTERED}>
      <form noValidate onSubmit={join} style={FORM}>
        <label style={LABEL}>
          Wi-Fi network
          <select
            size={6}
            value={ssid}
            onChange={(event) => setChosen(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              passwordRef.current?.focus();
            }}
            autoFocus
            style={FIELD}
          >
            {names.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {names.length === 0 && <p style={{ margin: "0 0 24px" }}>Looking for networks...</p>}
        <label style={LABEL}>
          Wi-Fi password
          <input
            ref={passwordRef}
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="off"
            style={FIELD}
          />
        </label>
        {/* Side by side, so that the form still fits a 720p screen. */}
        <div style={{ display: "flex", gap: 16 }}>
          <button type="submit" disabled={busy} style={{ ...BUTTON, opacity: busy ? 0.5 : 1 }}>
            {busy ? "Connecting..." : "Connect"}
          </button>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              style={{ ...SECONDARY, width: "auto", marginTop: 8, padding: "12px 32px" }}
            >
              Back
            </button>
          )}
        </div>
        {error && (
          <p role="alert" style={{ margin: "24px 0 0" }}>
            {error}
          </p>
        )}
        {onIdle && <p style={{ margin: "24px 0 0", fontSize: 24 }}>Press Escape to go back</p>}
        {serial && <p style={{ margin: "24px 0 0", fontSize: 24 }}>Serial number: {serial}</p>}
      </form>
    </div>
  );
}

/**
 * The names of the networks in range, strongest first as they were first seen.
 * One found later is added at the end, so that the list does not move under the
 * person choosing from it.
 */
function useNetworks(): string[] {
  const [names, setNames] = React.useState<string[]>([]);

  React.useEffect(() => {
    let stopped = false;
    let timer: number | undefined;

    async function look() {
      try {
        const res = await fetch("/networks", {
          cache: "no-store",
          signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
        });
        if (!stopped && res.ok) {
          const { networks } = (await res.json()) as { networks: Network[] };
          const found = networks.map((network) => network.ssid);
          setNames((old) => [...old, ...found.filter((name) => !old.includes(name))]);
        }
      } catch {
        // Asked again below.
      }
      if (!stopped) timer = window.setTimeout(look, LOOK_AGAIN_MS);
    }

    void look();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, []);

  return names;
}
