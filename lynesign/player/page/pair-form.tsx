// Shown on a player that is not paired: where the server is, and the code. A Pi
// LyneSign owns takes its license code here, any other player the pairing code
// created in the dashboard. An enrolled Pi whose key is refused is asked for a
// new license code only.

import * as React from "react";

/** Longer than the agent waits for the server, so that its answer arrives. */
const PAIR_TIMEOUT_MS = 60_000;

/** The middle of the screen, in text large enough to read on a TV across a room. */
export const CENTERED: React.CSSProperties = {
  position: "absolute",
  inset: 0,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  color: "#ffffff",
  fontFamily: "system-ui, sans-serif",
  fontSize: 32,
};
export const FORM: React.CSSProperties = { width: 720, maxWidth: "90%" };
export const LABEL: React.CSSProperties = { display: "block", marginBottom: 24 };
export const FIELD: React.CSSProperties = {
  display: "block",
  width: "100%",
  boxSizing: "border-box",
  marginTop: 8,
  padding: 12,
  fontSize: 32,
  color: "#000000",
  backgroundColor: "#ffffff",
  border: 0,
  borderRadius: 6,
};
export const BUTTON: React.CSSProperties = { ...FIELD, fontWeight: 600, cursor: "pointer" };
/** For what is not the usual next step. */
export const SECONDARY: React.CSSProperties = {
  ...BUTTON,
  marginTop: 24,
  color: "#ffffff",
  backgroundColor: "transparent",
  border: "2px solid #ffffff",
};

export function PairForm({
  serverUrl,
  serial,
  onChooseNetwork,
}: {
  /** Null on an enrolled Pi, which knows its server and takes a license code. */
  serverUrl: string | null;
  serial: string;
  /** For a network that joins but does not reach LyneSign. */
  onChooseNetwork: () => void;
}): React.JSX.Element {
  const enrolled = serverUrl === null;
  const [address, setAddress] = React.useState(serverUrl ?? "");
  const [code, setCode] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function pair(event: React.FormEvent) {
    event.preventDefault();
    const server = address.trim();
    // Codes are uppercase and matched exactly.
    const pairingCode = code.trim().toUpperCase();
    if (!enrolled && !/^https?:\/\/[^/]/i.test(server)) {
      return setError("Enter the server address, starting with http:// or https://.");
    }
    if (pairingCode === "") return setError("Enter the code.");

    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/pair", {
        method: "POST",
        headers: { "content-type": "application/json", "x-lynesign-player": "1" },
        body: JSON.stringify({ serverUrl: server, pairingCode }),
        signal: AbortSignal.timeout(PAIR_TIMEOUT_MS),
      });
      // On success the next look at the state takes this form away.
      if (!res.ok) setError((await res.json()).error);
    } catch {
      setError("The player did not answer. Try again.");
    }
    setBusy(false);
  }

  return (
    <div style={CENTERED}>
      <form noValidate onSubmit={pair} style={FORM}>
        {enrolled ? (
          <p style={{ margin: "0 0 24px" }}>LyneSign no longer accepts this player.</p>
        ) : (
          <label style={LABEL}>
            Server address
            <input
              type="url"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              autoFocus={serverUrl === ""}
              style={FIELD}
            />
          </label>
        )}
        <label style={LABEL}>
          {enrolled ? "License code" : "License code or screen pairing code"}
          <input
            value={code}
            onChange={(event) => setCode(event.target.value)}
            autoFocus={serverUrl !== ""}
            autoComplete="off"
            spellCheck={false}
            style={FIELD}
          />
        </label>
        <button type="submit" disabled={busy} style={{ ...BUTTON, opacity: busy ? 0.5 : 1 }}>
          Pair
        </button>
        {error && (
          <p role="alert" style={{ margin: "24px 0 0" }}>
            {error}
          </p>
        )}
        <button type="button" onClick={onChooseNetwork} style={SECONDARY}>
          Choose another network
        </button>
        {serial && <p style={{ margin: "24px 0 0", fontSize: 24 }}>Serial number: {serial}</p>}
      </form>
    </div>
  );
}
