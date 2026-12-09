"use client";

import { useState } from "react";
import type { ReactNode } from "react";

import { Button } from "./Button";

/** `label` may carry hidden text that tells apart several of them on one screen. */
type CopyButtonProps = { value: string; label: ReactNode; copiedLabel: string };

/** Copies a value (a one-time secret, the embed code); the change of label is announced through a status region. */
export function CopyButton({ value, label, copiedLabel }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <Button
        size="sm"
        icon={copied ? "check" : "copy"}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
          } catch {
            // No clipboard (insecure context, denied permission): the secret stays selectable as one word.
          }
        }}
      >
        {copied ? copiedLabel : label}
      </Button>
      {/* A plain polite live region; <output> would imply a calculation result. */}
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <span role="status" className="bc-sr-only">
        {copied ? copiedLabel : ""}
      </span>
    </>
  );
}
