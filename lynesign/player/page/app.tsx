// The player page. It asks the agent on the same machine what to show, draws it,
// and tells the agent what was shown. It runs unattended for months, so nothing
// that goes wrong here may stop it for good.

import * as React from "react";

import { CanvasPlayer } from "../../src/components/player/canvas-player";
import type { AiredReport, PlayerState, Showing } from "../shared/protocol";
import { PairForm } from "./pair-form";
import { IdleScreen, PlaylistPlayer } from "./playlist-player";

const POLL_MS = 2000;
const REQUEST_TIMEOUT_MS = 10_000;
/** How long the idle screen covers for content that could not be drawn. */
const REDRAW_MS = 10_000;

type ReadyState = Extract<PlayerState, { status: "ready" }>;

export function App(): React.JSX.Element {
  const state = useAgentState();

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        overflow: "hidden",
        backgroundColor: "#000000",
        cursor: state?.status === "unpaired" ? "default" : "none",
      }}
    >
      {state === null ? (
        <IdleScreen />
      ) : state.status === "unpaired" ? (
        <PairForm serverUrl={state.serverUrl} />
      ) : (
        <Recover key={state.contentKey}>
          <Playback state={state} />
        </Recover>
      )}
    </div>
  );
}

function Playback({ state }: { state: ReadyState }) {
  const { content, contentKey, online } = state;
  const size = useWindowSize();

  switch (content.kind) {
    case "playlist":
      return (
        <PlaylistPlayer
          items={content.items}
          online={online}
          onShown={(item, startedAt, seconds) =>
            report(contentKey, item.mediaAssetId, startedAt, seconds)
          }
        />
      );
    case "canvas":
      return (
        <CanvasPlayer
          manifest={content.canvas}
          width={size.width}
          height={size.height}
          online={online}
          fallback={<IdleScreen />}
          onShown={(frame, startedAt, seconds) => {
            const id = (frame.image ?? frame.video)?.mediaAssetId;
            // Text, clock and web frames are not recorded.
            if (id) report(contentKey, id, startedAt, seconds);
          }}
        />
      );
    default:
      return <IdleScreen />;
  }
}

/** The latest state the agent gave. Null until it has given one. */
function useAgentState(): PlayerState | null {
  const [state, setState] = React.useState<PlayerState | null>(null);

  React.useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let seen = "";
    let ready = false;

    async function poll() {
      try {
        const res = await fetch("/state", {
          cache: "no-store",
          // Also how the agent knows that this page is alive.
          headers: { "x-lynesign-showing": showing(ready) },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        const text = await res.text();
        // The same answer again changes nothing on screen.
        if (!stopped && res.ok && text !== seen) {
          const next: unknown = JSON.parse(text);
          if (isPlayerState(next)) {
            seen = text;
            ready = next.status === "ready";
            setState(next);
          }
        }
      } catch {
        // The agent is restarting or busy. What is on screen stays.
      }
      if (!stopped) timer = window.setTimeout(poll, POLL_MS);
    }

    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, []);

  return state;
}

/** What is on the screen now. Every way of having nothing to show draws the idle screen. */
function showing(ready: boolean): Showing {
  return ready && !document.querySelector("[data-idle]") ? "content" : "idle";
}

function isPlayerState(value: unknown): value is PlayerState {
  const state = value as Partial<ReadyState> | { status: "unpaired" } | null;
  if (state?.status === "unpaired") return true;
  return (
    state?.status === "ready" &&
    typeof state.contentKey === "string" &&
    typeof state.content?.kind === "string"
  );
}

/** Tells the agent about an airing. One it cannot take is lost, playback goes on. */
function report(
  contentKey: string,
  mediaAssetId: string,
  startedAt: Date,
  seconds: number,
): void {
  const body: AiredReport = {
    contentKey,
    mediaAssetId,
    startedAt: startedAt.toISOString(),
    durationSeconds: seconds,
  };
  fetch("/aired", {
    method: "POST",
    headers: { "content-type": "application/json", "x-lynesign-player": "1" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }).catch((err) => console.warn("Reporting an airing failed.", err));
}

function useWindowSize() {
  const read = () => ({ width: window.innerWidth, height: window.innerHeight });
  const [size, setSize] = React.useState(read);

  React.useEffect(() => {
    const onResize = () => setSize(read());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return size;
}

/** Without this, one fault while drawing would leave the screen black for good. */
class Recover extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  private timer: number | undefined;

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.timer = window.setTimeout(() => this.setState({ failed: false }), REDRAW_MS);
  }

  componentWillUnmount() {
    window.clearTimeout(this.timer);
  }

  render() {
    return this.state.failed ? <IdleScreen /> : this.props.children;
  }
}
