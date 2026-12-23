import { render } from "preact";
import styles from "virtual:bubblechat-styles";
import { createApi, isUnauthorized } from "./api/client";
import { createSessionStore } from "./chat/session-store";
import { languageCandidates, requestedLanguages } from "./i18n/language";
import { linkPage, type PageLink } from "./page-api";
import { App } from "./ui/App";

export const HOST_TAG = "bubblechat-widget";
/**
 * Fired on the host by a page that takes the widget away (the panel's «Probar» view, a single-page app): the
 * tree is unmounted, so its effects end with it. Removing the host alone leaves them running, matchMedia
 * listeners included. Mirrored in src/ui/templates/appearance/TryWidget.tsx.
 */
export const UNMOUNT_EVENT = "bubblechat:unmount";

/** The embed tag; `currentScript` is only set while the script first runs. */
function findScript(doc: Document): HTMLScriptElement | null {
  // Through the prototype getter: named elements such as <img name="currentScript">
  // shadow `document.currentScript` (DOM clobbering).
  const current: unknown = Object.getOwnPropertyDescriptor(Document.prototype, "currentScript")?.get?.call(doc);
  if (current instanceof HTMLScriptElement) return current;
  const tags = doc.querySelectorAll<HTMLScriptElement>('script[data-appearance][src$="/widget.js"]');
  return tags[tags.length - 1] ?? null;
}

/**
 * Mounts the widget once per page. Before the visitor opens it, the only work is reading the public config (and
 * giving up a remembered session when it no longer allows them): no session is created and nothing is stored.
 */
export function start(doc: Document = document): void {
  const script = findScript(doc);
  const appearanceId = script?.dataset.appearance;
  if (!script || !appearanceId) {
    console.warn("BubbleChat: embed <script> with data-appearance not found.");
    return;
  }
  const apiOrigin = new URL(script.src).origin;
  // A page with a nonce-based CSP (the panel's «Probar» view) loads the script with its nonce; the shadow
  // root's <style> needs the same one. Empty on a page without one.
  const nonce = script.nonce;
  if (doc.body) void mount(doc, apiOrigin, appearanceId, nonce);
  else doc.addEventListener("DOMContentLoaded", () => void mount(doc, apiOrigin, appearanceId, nonce), { once: true });
}

async function mount(doc: Document, apiOrigin: string, appearanceId: string, nonce: string): Promise<void> {
  // The host goes in synchronously so a second copy of the script finds it.
  if (doc.querySelector(HOST_TAG)) return;
  // Registered, so a page that hides its undefined elements while they load (`:not(:defined)`) does not hide this one.
  if (!customElements.get(HOST_TAG)) customElements.define(HOST_TAG, class extends HTMLElement {});
  const host = doc.createElement(HOST_TAG);
  const root = host.attachShadow({ mode: "open" });
  doc.body.append(host);
  // Listening from now: the page may take the widget away while the config loads, and keep the host a while.
  let page: PageLink | undefined;
  let unmounted = false;
  host.addEventListener(
    UNMOUNT_EVENT,
    () => {
      unmounted = true;
      // First: a turn that ends while the tree goes away must not reach the page.
      page?.unlink();
      render(null, root);
    },
    { once: true },
  );

  const api = createApi(apiOrigin);
  const store = createSessionStore(appearanceId);
  // A conversation the visitor opened here (or chose to remember) has an entry. Peeks without writing or clearing
  // (the proactive bubble relies on that); the language picked in it goes first, else the page's and the browser's.
  const picked = store.peek()?.language;
  let config;
  try {
    config = await api.config(appearanceId, languageCandidates([picked, ...requestedLanguages(doc)]));
  } catch {
    console.warn("BubbleChat: the chat is not available on this page.");
    return;
  }
  // The page took the widget away while the config loaded: nothing to mount.
  if (unmounted || !host.isConnected) return;
  // The config decides whether localStorage is allowed at all; a stale entry is retired here when it is not.
  const forgotten = store.configure(config.conversationPersistence);
  // Back to its 24 hours; nothing here waits for the answer or uses that token again.
  if (forgotten !== undefined) {
    api.persistence(forgotten, { remember: false }).catch((error: unknown) => {
      // Refused: this tab may hold it too, and must not open the chat with it.
      if (isUnauthorized(error)) store.clear(forgotten);
    });
  }
  if (picked && config.language === picked) store.choose(picked);

  // Only the copy that mounts gets here, so the page gets one set of methods and one `ready` per mount.
  page = linkPage(host, appearanceId);
  render(
    <>
      <style nonce={nonce || undefined}>{styles}</style>
      <App config={config} api={api} apiOrigin={apiOrigin} store={store} page={page} />
    </>,
    root,
  );
  page.bind();
  page.emit("ready", config.language);
}
