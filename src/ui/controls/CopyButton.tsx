"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { Button } from "./Button";

/** `label` may carry hidden text that tells apart several of them on one screen. */
type CopyButtonProps = {
  value: string;
  label: ReactNode;
  copiedLabel: string;
  /** Announced when the browser refuses the clipboard; without it the failure is silent. */
  failedLabel?: string;
};

/** How long the outcome stays before the button offers to copy again. */
const OUTCOME_MS = 5000;

/** Copies a value (a one-time secret, the embed code); the outcome is announced through a status region. */
export function CopyButton({ value, label, copiedLabel, failedLabel }: CopyButtonProps) {
  const [outcome, setOutcome] = useState<"copied" | "failed">();
  const copied = outcome === "copied";

  // Back to rest, so that copying again changes the region's text and is announced again.
  useEffect(() => {
    if (outcome === undefined) return;
    const timer = setTimeout(() => setOutcome(undefined), OUTCOME_MS);
    return () => clearTimeout(timer);
  }, [outcome]);

  return (
    <>
      <Button
        size="sm"
        icon={copied ? "check" : "copy"}
        onClick={async () => {
          setOutcome(undefined);
          try {
            await navigator.clipboard.writeText(value);
            setOutcome("copied");
          } catch {
            // No clipboard (insecure context, denied permission): the secret stays selectable as one word.
            setOutcome("failed");
          }
        }}
        onBlur={() => setOutcome(undefined)}
      >
        {copied ? copiedLabel : label}
      </Button>
      {/* A plain polite live region; <output> would imply a calculation result. */}
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <span role="status" className="bc-sr-only">
        {copied ? copiedLabel : outcome === "failed" ? failedLabel : ""}
      </span>
    </>
  );
}
