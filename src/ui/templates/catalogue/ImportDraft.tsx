"use client";

import { createContext, useContext, useState } from "react";
import type { ReactNode } from "react";

import { Button } from "../../controls/Button";

type Draft = { applied: string; changed: boolean; change: (options: string) => void };

const DraftContext = createContext<Draft>({ applied: "", changed: false, change: () => undefined });

export const useImportDraft = () => useContext(DraftContext);

/** Shared by the options form and Aplicar, which sit apart: Aplicar must not apply other options than those on screen. */
export function ImportDraft({ applied, children }: { applied: string; children: ReactNode }) {
  const [typed, setTyped] = useState(applied);
  // A new preview starts from its own options.
  const [seen, setSeen] = useState(applied);
  if (seen !== applied) {
    setSeen(applied);
    setTyped(applied);
  }
  return <DraftContext value={{ applied, changed: typed !== applied, change: setTyped }}>{children}</DraftContext>;
}

/** Aplicar, disabled with its reason while the options on screen differ from the preview's. */
export function ImportApply({ label, reason, children }: { label: string; reason: string; children: ReactNode }) {
  const { changed } = useImportDraft();
  if (!changed) return children;
  return (
    <Button variant="primary" disabled disabledReason={reason}>
      {label}
    </Button>
  );
}
