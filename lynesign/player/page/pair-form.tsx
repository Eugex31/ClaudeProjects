// Shown on a player that is not paired: where the server is, and the pairing code
// created in the dashboard.

import * as React from "react";

/** Longer than the agent waits for the server, so that its answer arrives. */
const PAIR_TIMEOUT_MS = 60_000;

const FIELD: React.CSSProperties = {
  display: "block",
  width: "100%",
  boxSizing: "border-box",
  marginTop: 8,
  padding: 12,
  fontSize: 20,
  color: "#000000",
  backgroundColor: "#ffffff",
  border: 0,
  borderRadius: 6,
};

export function PairForm({ serverUrl }: { serverUrl: string }): React.JSX.Element {
  const [address, setAddress] = React.useState(serverUrl);
  const [code, setCode] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function pair(event: React.FormEvent) {
    event.preventDefault();
    const server = address.trim();
    // Codes are uppercase and matched exactly.
    const pairingCode = code.trim().toUpperCase();
    if (!/^https?:\/\/[^/]/i.test(server)) {
      return setError("Enter the server address, starting with http:// or https://.");
    }
    if (pairingCode === "") return setError("Enter the pairing code.");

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
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "#ffffff",
        fontFamily: "system-ui, sans-serif",
        fontSize: 20,
      }}
    >
      <form noValidate onSubmit={pair} style={{ width: 420, maxWidth: "90%" }}>
        <label style={{ display: "block", marginBottom: 20 }}>
          Server address
          <input
            type="url"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            autoFocus
            style={FIELD}
          />
        </label>
        <label style={{ display: "block", marginBottom: 20 }}>
          Pairing code
          <input
            value={code}
            onChange={(event) => setCode(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            style={FIELD}
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          style={{ ...FIELD, fontWeight: 600, cursor: "pointer", opacity: busy ? 0.5 : 1 }}
        >
          Pair
        </button>
        {error && (
          <p role="alert" style={{ margin: "20px 0 0" }}>
            {error}
          </p>
        )}
      </form>
    </div>
  );
}
