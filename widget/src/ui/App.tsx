import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { WidgetApi } from "../api/client";
import type { PublicConfig } from "../api/types";
import type { SessionStore } from "../chat/session-store";
import { useChat } from "../chat/use-chat";
import { requestedLanguages } from "../i18n/language";
import { messagesFor } from "../i18n/messages";
import { coatAccent, useColorScheme } from "./appearance";
import { Icon } from "./icons";
import { Panel } from "./Panel";
import { ProactiveBubble } from "./ProactiveBubble";
import { useProactive } from "./proactive";

type Props = {
  /** The config the page loaded with; the language picker and a new conversation replace it. */
  config: PublicConfig;
  api: WidgetApi;
  apiOrigin: string;
  store: SessionStore;
};

export function App({ config: initialConfig, api, apiOrigin, store }: Props) {
  const [config, setConfig] = useState(initialConfig);
  // The server chose it among the bot's languages: sessions and turns go in the language of the texts.
  const language = config.language;
  const t = messagesFor(language);
  const scheme = useColorScheme(config.theme);
  const accent = coatAccent(config.style.accent);
  const chat = useChat({ api, store, appearanceId: config.appearanceId, language, t });
  const configRequestRef = useRef(0);
  const [open, setOpen] = useState(false);
  // Once the visitor opens the chat or dismisses the bubble it never returns in this mounted widget.
  const [bubbleDone, setBubbleDone] = useState(false);
  // A session stored in the tab means the visitor opened the chat there; any new one comes from opening it.
  const [hasSession] = useState(() => store.peek() !== null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const showProactive = useProactive({
    config: config.proactive,
    message: config.texts.proactiveMessage,
    statusActive: config.status.state === "active",
    hasSession,
    consumed: bubbleDone || open,
  });

  const openChat = () => {
    // Nothing is stored until this first click; before it, only the page load read a conversation already there.
    setBubbleDone(true);
    if (chat.phase === "idle") void chat.start();
    setOpen(true);
  };

  const toggle = () => {
    if (open) setOpen(false);
    else openChat();
  };

  const dismissBubble = () => {
    setBubbleDone(true);
    launcherRef.current?.focus();
  };

  const close = useCallback(() => setOpen(false), []);

  /**
   * The config in the first candidate that fits. Undefined when a later request took its place, whether this
   * one answered or failed: only the latest one may change the interface or report an error. Rejects on failure.
   */
  async function loadConfig(candidates: string[]): Promise<string | undefined> {
    const request = ++configRequestRef.current;
    const latest = () => request === configRequestRef.current;
    let next: PublicConfig;
    try {
      next = await api.config(config.appearanceId, candidates);
    } catch (error) {
      if (latest()) throw error;
      return undefined;
    }
    if (!latest()) return undefined;
    setConfig(next);
    // Apply the appearance's current policy to the store before any language choice or further action.
    chat.applyConfig(next.conversationPersistence);
    return next.language;
  }

  // The history already shown stays as it was written; from here on texts and turns are in the new language.
  async function pickLanguage(next: string): Promise<void> {
    try {
      const picked = await loadConfig([next]);
      if (picked) chat.chooseLanguage(picked);
    } catch {
      chat.notify(t.languageError);
    }
  }

  // A picked language lasts as long as its conversation: a new one goes back to the page's and the browser's.
  const restart = () =>
    chat.restart(store.chosen() ? loadConfig(requestedLanguages()).catch(() => undefined) : undefined);

  // On the widget's root, so Escape also works with the focus on the launcher.
  useEffect(() => {
    const root = rootRef.current;
    if (!open || !root) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Stops a modal dialog from also handling it as its own close request.
      event.preventDefault();
      close();
    };
    root.addEventListener("keydown", onKeyDown);
    return () => root.removeEventListener("keydown", onKeyDown);
  }, [open, close]);

  // Back to the launcher once it is shown again (it is hidden on phones while open).
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (wasOpenRef.current && !open) launcherRef.current?.focus();
    wasOpenRef.current = open;
  }, [open]);

  return (
    <div
      ref={rootRef}
      class="bc-widget"
      lang={language}
      data-theme={scheme}
      data-open={open ? "" : undefined}
      data-bc-coat={accent ? "" : undefined}
      style={accent ? `--bc-widget-accent:${accent}` : undefined}
      data-position={config.style.position}
      data-radius={config.style.radius}
      data-density={config.style.density}
    >
      {open && (
        <Panel
          config={config}
          apiOrigin={apiOrigin}
          chat={chat}
          t={t}
          onClose={close}
          onRestart={restart}
          onPickLanguage={(next) => void pickLanguage(next)}
        />
      )}
      {showProactive && !open && !bubbleDone && (
        <ProactiveBubble message={config.texts.proactiveMessage.trim()} t={t} onOpen={openChat} onDismiss={dismissBubble} />
      )}
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <div class="sr-only w-pro-live" role="status" aria-live="polite">
        {showProactive && !open && !bubbleDone ? config.texts.proactiveMessage.trim() : ""}
      </div>
      <button
        ref={launcherRef}
        class="launcher"
        type="button"
        aria-expanded={open}
        aria-label={open ? t.close : config.texts.launcherLabel}
        onClick={toggle}
      >
        <Icon name={open ? "down" : "chat"} />
      </button>
    </div>
  );
}
