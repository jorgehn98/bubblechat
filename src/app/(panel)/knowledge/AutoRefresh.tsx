"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const INTERVAL_MS = 3000;

/**
 * Re-reads the page every few seconds while `active` (a document is being processed), and stops
 * when it is not. It refreshes the server data in place, so an open dialog and what is typed in
 * it stay as they are, which a meta refresh would not do. A hidden tab does not poll.
 */
export function AutoRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, INTERVAL_MS);
    return () => clearInterval(timer);
  }, [active, router]);
  return null;
}
