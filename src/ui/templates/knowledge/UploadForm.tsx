"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { Button } from "../../controls/Button";
import { Hidden } from "../Hidden";
import styles from "./knowledge.module.css";

type UploadFormProps = {
  /** The route that receives the form as a multipart POST. */
  url: string;
  hidden?: Record<string, string>;
  submitLabel: ReactNode;
  /** Shown from the moment the form is sent until the page changes: extraction runs in the request and can take a while. */
  pendingLabel: string;
  children: ReactNode;
};

/**
 * The file form as a plain multipart POST: it works without script. With script it also keeps
 * the dialog open and shows `pendingLabel` on the button while the browser waits for the answer,
 * since the page only changes when the route redirects.
 */
export function UploadForm({ url, hidden, submitLabel, pendingLabel, children }: UploadFormProps) {
  const [pending, setPending] = useState(false);

  // Coming back to this page from the browser's cache must not leave the button waiting.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(false);
    };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  return (
    <form
      action={url}
      method="post"
      encType="multipart/form-data"
      noValidate
      className={styles.stack}
      onSubmit={(event) => {
        // The dialog closes on any submit inside it; this one stays open to show the wait. The native post goes on.
        event.stopPropagation();
        setPending(true);
      }}
    >
      <Hidden values={hidden} />
      {children}
      <div className={styles.submit}>
        <Button type="submit" variant="primary" loading={pending} loadingLabel={pendingLabel}>
          {submitLabel}
        </Button>
      </div>
      {/* <output> is a live region: the wait is announced. */}
      <output className="bc-sr-only">{pending ? pendingLabel : ""}</output>
    </form>
  );
}
