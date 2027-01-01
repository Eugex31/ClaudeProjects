"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const EVERY_MS = 15_000;

/**
 * Loads the page's data again while it is in view, as what a Pi reports changes
 * with nobody clicking. What is typed or open on the page stays.
 */
export function AutoRefresh({ everyMs = EVERY_MS }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = window.setInterval(refresh, everyMs);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router, everyMs]);
  return null;
}
