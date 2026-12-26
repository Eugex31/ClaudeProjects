"use client";

import * as React from "react";
import { Pause, Play, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { DemoWatermark } from "@/components/app/demo-watermark";
import { CanvasPlayer } from "@/components/player/canvas-player";
import type { CanvasManifest } from "@/lib/player/canvas-manifest";

export interface CanvasPreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canvasId: string;
  /** When true, lay a static, non-interactive "Demo" watermark over the play
   * surface. Additive: no layout or playback change. */
  demoWatermark?: boolean;
  /** Optional muted line shown directly under the dialog title. */
  headerNote?: string;
}

/** Widest the play surface draws inside the dialog. A wider canvas scales down;
 * a narrower one is drawn at its own size. */
const MAX_STAGE_WIDTH = 760;

/**
 * Plays one canvas the way a paired screen would. On open it fetches
 * `/api/canvas/[id]/preview` (the shared manifest, session-authed) and hands it
 * to {@link CanvasPlayer}, the renderer the screens use. Controls are pause /
 * resume and restart, which returns every panel to its first frame. A non-OK
 * response shows an inline message instead of the stage.
 */
export function CanvasPreviewDialog({
  open,
  onOpenChange,
  canvasId,
  demoWatermark = false,
  headerNote,
}: CanvasPreviewDialogProps) {
  const [manifest, setManifest] = React.useState<CanvasManifest | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [playing, setPlaying] = React.useState(true);
  const [restartNonce, setRestartNonce] = React.useState(0);

  // Fetch the manifest each time the dialog opens, so it reflects edits once the
  // editor has refreshed.
  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setError(null);
      setManifest(null);
      setPlaying(true);
      setRestartNonce(0);
      try {
        const res = await fetch(`/api/canvas/${canvasId}/preview`);
        if (!res.ok) throw new Error("unavailable");
        const data = (await res.json()) as CanvasManifest;
        if (cancelled) return;
        setManifest(data);
      } catch {
        if (!cancelled) setError("This canvas could not be loaded.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [open, canvasId]);

  function restart() {
    setPlaying(true);
    setRestartNonce((n) => n + 1);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Play canvas</DialogTitle>
          {headerNote ? (
            <p className="text-sm text-muted-foreground">{headerNote}</p>
          ) : null}
          <DialogDescription>
            Plays every panel on its own frame timing, the way an assigned screen
            would.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <Skeleton className="mx-auto aspect-video w-full max-w-[760px]" />
        ) : error ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {error}
          </p>
        ) : !manifest || manifest.panels.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            This canvas has no panels to play yet.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="overflow-auto rounded-lg border border-hairline bg-canvas p-3">
              <div className="relative mx-auto w-fit">
                <CanvasPlayer
                  manifest={manifest}
                  width={Math.min(MAX_STAGE_WIDTH, manifest.width)}
                  height={
                    (Math.min(MAX_STAGE_WIDTH, manifest.width) *
                      manifest.height) /
                    manifest.width
                  }
                  playing={playing}
                  restartNonce={restartNonce}
                />
                {demoWatermark ? <DemoWatermark /> : null}
              </div>
            </div>

            <div className="flex items-center justify-end gap-1.5">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPlaying((p) => !p)}
              >
                {playing ? <Pause aria-hidden /> : <Play aria-hidden />}
                {playing ? "Pause" : "Resume"}
              </Button>
              <Button variant="outline" size="sm" onClick={restart}>
                <RotateCcw aria-hidden />
                Restart
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
