"use client";

import { Button } from "@/ui/controls/Button";
import { InlineAlert } from "@/ui/feedback/InlineAlert";
import { PageHeader } from "@/ui/layout/PageHeader";
import { fill } from "@/ui/templates/fill";
import type { Messages } from "@/platform/i18n";

/** The server's error digest, the one id that matches the server log; never the message. */
export function digestOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("digest" in error)) return undefined;
  return typeof error.digest === "string" ? error.digest : undefined;
}

/**
 * What a person sees when a page fails: what happened, a reference for the server log,
 * and a retry. The exception's message never reaches it: in production Next.js replaces
 * it anyway, and in development it may hold query details.
 */
export function ErrorScreen({
  texts,
  error,
  retry,
}: {
  texts: Messages["errors"]["page"];
  error: unknown;
  retry: () => void;
}) {
  const digest = digestOf(error);
  return (
    <main className="bc-error-page">
      <div className="bc-error-sheet">
        <PageHeader title={texts.title} />
        <InlineAlert tone="danger" role="alert">
          {texts.text}
          {digest !== undefined && <span className="bc-error-reference">{fill(texts.reference, { digest })}</span>}
        </InlineAlert>
        <div className="bc-error-actions">
          <Button variant="primary" icon="refresh" onClick={retry}>
            {texts.retry}
          </Button>
          <Button variant="ink" href="/">
            {texts.home}
          </Button>
        </div>
      </div>
    </main>
  );
}