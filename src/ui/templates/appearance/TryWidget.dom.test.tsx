// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"disableJavaScriptFileLoading":true,"handleDisabledFileLoadingAsSuccess":true}}
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TryWidget } from "./TryWidget";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLElement;
beforeEach(() => {
  // What Next.js leaves in the document it served: a script stamped with the CSP nonce.
  const framework = document.createElement("script");
  framework.setAttribute("nonce", "");
  framework.nonce = "document-nonce";
  document.head.append(framework);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  document.querySelectorAll("script, bubblechat-widget").forEach((node) => node.remove());
  container.remove();
});

const widgetScript = () => document.body.querySelector<HTMLScriptElement>('script[src="/widget.js"]');

describe("TryWidget", () => {
  it("loads the real widget for its appearance with the document's nonce, and takes it away when the page goes", async () => {
    await act(async () => root.render(<TryWidget appearanceId="app-1" />));
    const script = widgetScript();
    expect(script?.dataset.appearance).toBe("app-1");
    expect(script?.nonce).toBe("document-nonce");
    // What the script mounts, which unmounts its tree on this event (widget/src/boot.tsx).
    const host = document.createElement("bubblechat-widget");
    const unmountedWhileAttached: boolean[] = [];
    host.addEventListener("bubblechat:unmount", () => unmountedWhileAttached.push(host.isConnected));
    document.body.append(host);

    await act(async () => root.unmount());
    expect(widgetScript()).toBeNull();
    expect(document.querySelector("bubblechat-widget")).toBeNull();
    expect(unmountedWhileAttached).toEqual([true]);
    // A script that was still loading finds no appearance and mounts nothing.
    expect(script?.dataset.appearance).toBeUndefined();
  });
});