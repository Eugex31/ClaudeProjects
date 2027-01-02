// The player page. It asks the agent on the same machine what to show, draws it,
// and tells the agent what was shown. It runs unattended for months, so nothing
// that goes wrong here may stop it for good.

import * as React from "react";

import { CanvasPlayer } from "../../src/components/player/canvas-player";
import type { AiredReport, PlayerState, Showing } from "../shared/protocol";
import { type BreakLog, IdleScreen, PlaylistPlayer } from "./playlist-player";
import { SetupScreen, useWifiKey, WifiForm } from "./setup-screen";
import { useWindowSize } from "./use-window-size";

const POLL_MS = 2000;
const REQUEST_TIMEOUT_MS = 10_000;
/** How long the idle screen covers for content that could not be drawn. */
const REDRAW_MS = 10_000;
/** How long the agent may go without answering before its breaks are dropped. */
const SILENT_MS = 5 * 60 * 1000;

type ReadyState = Extract<PlayerState, { status: "ready" }>;

export function App(): React.JSX.Element {
  const state = useAgentState();
  // Here, so that a change of content does not forget it.
  const breakLogRef = React.useRef<BreakLog>({
    weather: null,
    turns: 0,
    ads: new Map(),
    last: null,
    asked: new Set(),
    scene: null,
  });
  const [wifiOpen, closeWifi] = useWifiKey(state?.status === "ready" && !state.online);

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
      ) : state.status !== "ready" ? (
        <SetupScreen state={state} />
      ) : state.asleep ? (
        // Black, and nothing runs: the picture and the TV are turned off too.
        <div data-idle />
      ) : (
        <Recover key={state.contentKey}>
          <Playback state={state} breakLogRef={breakLogRef} />
        </Recover>
      )}
      {/* Over the content, which plays on underneath. */}
      {wifiOpen && (
        <div style={{ position: "absolute", inset: 0, zIndex: 10, backgroundColor: "#000000" }}>
          <WifiForm onJoined={closeWifi} onIdle={closeWifi} />
        </div>
      )}
    </div>
  );
}

function Playback({
  state,
  breakLogRef,
}: {
  state: ReadyState;
  breakLogRef: React.RefObject<BreakLog>;
}) {
  const { content, contentKey, online, breaks } = state;
  const size = useWindowSize();

  switch (content.kind) {
    case "playlist":
    // With nothing to play, the player has the breaks to show, or the logo.
    case "idle":
      return (
        <PlaylistPlayer
          items={content.kind === "playlist" ? content.items : []}
          online={online}
          onShown={(item, startedAt, seconds) =>
            report(contentKey, item.mediaAssetId, startedAt, seconds)
          }
          breaks={breaks}
          onBreakShown={(sponsorId, startedAt, seconds) =>
            report(contentKey, null, startedAt, seconds, { sponsorId })
          }
          onAdShown={(adId, startedAt, seconds) =>
            report(contentKey, null, startedAt, seconds, { adId })
          }
          breakLogRef={breakLogRef}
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

/**
 * The latest state the agent gave. Null until it has given one. An agent that
 * has stopped answering keeps its content on screen but loses its breaks: only
 * it can tell when their weather is too old.
 */
function useAgentState(): PlayerState | null {
  const [state, setState] = React.useState<PlayerState | null>(null);
  const [silent, setSilent] = React.useState(false);

  React.useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let seen = "";
    let ready = false;
    let silence: number | undefined;

    /** Timed by a timer, which a change of the Pi's clock does not move. */
    function heard() {
      setSilent(false);
      window.clearTimeout(silence);
      silence = window.setTimeout(() => setSilent(true), SILENT_MS);
    }

    async function poll() {
      try {
        const res = await fetch("/state", {
          cache: "no-store",
          // Also how the agent knows that this page is alive.
          headers: { "x-lynesign-showing": showing(ready) },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        const text = await res.text();
        if (!stopped && res.ok) {
          // The same answer again changes nothing on screen.
          if (text === seen) heard();
          else {
            const next: unknown = JSON.parse(text);
            if (isPlayerState(next)) {
              seen = text;
              ready = next.status === "ready";
              setState(next);
              heard();
            }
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
      window.clearTimeout(silence);
    };
  }, []);

  return silent && state?.status === "ready" ? { ...state, breaks: null } : state;
}

/** What is on the screen now. Every way of having nothing to show draws the idle screen. */
function showing(ready: boolean): Showing {
  return ready && !document.querySelector("[data-idle]") ? "content" : "idle";
}

function isPlayerState(value: unknown): value is PlayerState {
  const state = value as Partial<ReadyState> | { status: "unpaired" | "waiting" } | null;
  if (state?.status === "unpaired" || state?.status === "waiting") return true;
  return (
    state?.status === "ready" &&
    typeof state.contentKey === "string" &&
    typeof state.content?.kind === "string"
  );
}

/** Tells the agent about an airing. One it cannot take is lost, playback goes on. */
function report(
  contentKey: string,
  mediaAssetId: string | null,
  startedAt: Date,
  seconds: number,
  /** For a break or a network ad, which have no media asset. */
  credit?: Pick<AiredReport, "sponsorId" | "adId">,
): void {
  const body: AiredReport = {
    contentKey,
    mediaAssetId,
    ...credit,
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
