import * as React from "react";

/**
 * For a video element that plays on a screen. An element that is taken off the
 * page keeps its decoder, and the video memory behind it, until the browser gets
 * round to collecting it. A Raspberry Pi has room for only a few, so the next
 * video stays black. Emptying the element gives both back at once.
 */
export function useReleaseVideo(): React.RefObject<HTMLVideoElement | null> {
  const ref = React.useRef<HTMLVideoElement>(null);

  React.useLayoutEffect(() => {
    const video = ref.current;
    if (!video) return;
    return () => {
      // Looked at after React has finished: an element that is still on the
      // page then, as in development's second mount, keeps playing.
      queueMicrotask(() => {
        if (video.isConnected) return;
        video.removeAttribute("src");
        video.load();
      });
    };
  }, []);

  return ref;
}
