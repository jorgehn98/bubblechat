"use client";

import { useEffect } from "react";

/** The element the widget mounts in, and the event that unmounts its tree (widget/src/boot.tsx). */
const HOST_TAG = "bubblechat-widget";
const UNMOUNT_EVENT = "bubblechat:unmount";

/**
 * Mounts the real widget (/widget.js) for one appearance on this page and takes it away when the page goes.
 * The panel is a single-page app, so a widget left in <body> would follow the user to every other page.
 *
 * The script carries the nonce of the document's CSP, read from a script that Next.js stamped with it when
 * the document loaded: after a client-side navigation the nonce of this render is not the document's, and the
 * widget gives the script's nonce to the <style> of its shadow root, which the panel's CSP would otherwise block.
 */
export function TryWidget({ appearanceId }: { appearanceId: string }) {
  useEffect(() => {
    const nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce ?? "";
    const script = document.createElement("script");
    script.src = "/widget.js";
    script.async = true;
    script.nonce = nonce;
    script.dataset.appearance = appearanceId;
    document.body.append(script);
    return () => {
      // A script still loading runs even once removed; without its appearance it mounts nothing.
      delete script.dataset.appearance;
      script.remove();
      const host = document.querySelector(HOST_TAG);
      // Unmounted first: removing the host alone leaves its effects running, matchMedia listeners included.
      host?.dispatchEvent(new Event(UNMOUNT_EVENT));
      host?.remove();
    };
  }, [appearanceId]);
  return null;
}