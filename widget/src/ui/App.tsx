import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { WidgetApi } from "../api/client";
import { MAX_TURN_CHARS, type PublicConfig } from "../api/types";
import type { SessionStore } from "../chat/session-store";
import { useChat } from "../chat/use-chat";
import { requestedLanguages } from "../i18n/language";
import { messagesFor } from "../i18n/messages";
import { type PageEventName, type PageLink, visitorActivated } from "../page-api";
import { coatAccent, useColorScheme } from "./appearance";
import { Icon } from "./icons";
import { Panel } from "./Panel";
import { ProactiveBubble } from "./ProactiveBubble";
import { useProactive } from "./proactive";

const KEY_EVENTS = ["keydown", "keypress", "keyup"] as const;

type Props = {
  /** The config the page loaded with; the language picker and a new conversation replace it. */
  config: PublicConfig;
  api: WidgetApi;
  apiOrigin: string;
  store: SessionStore;
  /** The host page: its methods call this App, and it hears of opening, closing and conversions. */
  page: PageLink;
};

export function App({ config: initialConfig, api, apiOrigin, store, page }: Props) {
  const [config, setConfig] = useState(initialConfig);
  // The server chose it among the bot's languages: sessions and turns go in the language of the texts.
  const language = config.language;
  const t = messagesFor(language);
  const scheme = useColorScheme(config.theme);
  const accent = coatAccent(config.style.accent);
  // An event names the interface's language when it goes out, which may be later than the turn that caused it.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  }, [language]);
  const emit = (name: PageEventName) => page.emit(name, languageRef.current);
  const chat = useChat({
    api,
    store,
    appearanceId: config.appearanceId,
    language,
    t,
    onConversationStarted: () => emit("conversation-started"),
    onContactSaved: () => emit("contact-saved"),
  });
  const configRequestRef = useRef(0);
  const [open, setOpen] = useState(false);
  // The page's methods may run twice before a render: they read this, not `open`.
  const openRef = useRef(false);
  // Taken away by the page: a config that arrives later starts no chat.
  useLayoutEffect(() => () => void (openRef.current = false), []);
  // A message the page sent while the chat was starting; it goes out once the chat is ready.
  const queuedRef = useRef<string | null>(null);
  // Set when the first open starts the chat: `chat.phase` is still idle until the next render, and the page
  // can open, close and open again before it (`open(); close(); send()`), which would start two sessions.
  const startedRef = useRef(false);
  // A chat that ended in a status asks again when it is next opened: the bot may be active by then.
  useLayoutEffect(() => {
    if (chat.phase === "status") startedRef.current = false;
  });
  const startChat = (startLanguage?: string) => {
    startedRef.current = true;
    void chat.start(startLanguage);
  };
  // Here, not in the panel, so closing the chat does not lose a message half written.
  const [draft, setDraft] = useState("");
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

  /** Every way to open or close: the launcher, the ×, Escape, the proactive bubble and the page's methods. */
  const show = (next: boolean) => {
    if (next === openRef.current) return;
    openRef.current = next;
    // Closed before the chat was ready: the visitor no longer waits for it.
    if (!next) queuedRef.current = null;
    // Opening the chat, by any way, uses up the bubble for this mounted widget.
    if (next) setBubbleDone(true);
    // Nothing is stored until this first open; before it, only the page load read a conversation already there.
    if (next && !startedRef.current) startChat();
    setOpen(next);
    emit(next ? "opened" : "closed");
  };
  const close = () => show(false);
  const openChat = () => show(true);

  const dismissBubble = () => {
    setBubbleDone(true);
    launcherRef.current?.focus();
  };

  // After every render, so the host's methods see this render's chat. A layout effect: it runs within
  // `render`, before boot gives the page the methods.
  useLayoutEffect(() =>
    page.control({
      isOpen: () => openRef.current,
      open: () => {
        if (!visitorActivated("open")) return false;
        show(true);
        return true;
      },
      close: () => {
        close();
        return true;
      },
      toggle: () => {
        if (!openRef.current && !visitorActivated("toggle")) return false;
        show(!openRef.current);
        return true;
      },
      // As a welcome button of kind `message`: the same text rules, never with a reply in progress.
      send: (raw) => {
        if (!visitorActivated("send")) return false;
        const text = typeof raw === "string" ? raw.trim() : "";
        if (!text || text.length > MAX_TURN_CHARS || chat.busy || queuedRef.current !== null) return false;
        if (chat.phase === "ready") {
          show(true);
          return chat.send(text);
        }
        // A chat that cannot take messages (bot not active, failed start) shows why only when the visitor opens it.
        // Before a session, the config's status is all there is to know: a bot it says is not active refuses it.
        if ((chat.phase !== "idle" && chat.phase !== "loading") || config.status.state !== "active") return false;
        queuedRef.current = text;
        show(true);
        return true;
      },
    }),
  );

  // The page's message waits for the start it caused (or one already running), and is dropped if it fails.
  useEffect(() => {
    const text = queuedRef.current;
    if (text === null || chat.phase === "idle" || chat.phase === "loading") return;
    queuedRef.current = null;
    if (chat.phase === "ready") chat.send(text);
  });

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
    // Open and not started: the chat shows why the bot is not active, and this answer is newer and in the new language.
    if (openRef.current && !startedRef.current) {
      if (next.status.state === "active") startChat(next.language);
      else chat.showStatus(next.status, messagesFor(next.language));
    }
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
    // Outside the shadow root the target is the widget, not a field, so the page's one-key shortcuts would take
    // what the visitor types. Escape, Tab and combinations stay the page's too.
    const keepTyping = (event: KeyboardEvent) => {
      const typed = event.key !== "Escape" && event.key !== "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey;
      if (typed && (event.target as Element).id === "bc-input") event.stopPropagation();
    };
    root.addEventListener("keydown", onKeyDown);
    for (const type of KEY_EVENTS) root.addEventListener(type, keepTyping);
    return () => {
      root.removeEventListener("keydown", onKeyDown);
      for (const type of KEY_EVENTS) root.removeEventListener(type, keepTyping);
    };
  });

  // Back to the launcher once it is shown again (it is hidden on phones while open), unless the focus is on
  // the page: the page closed it with its own control, which keeps the focus.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    const active = document.activeElement;
    const onPage = active && active !== document.body && active !== (rootRef.current?.getRootNode() as ShadowRoot | undefined)?.host;
    if (wasOpenRef.current && !open && !onPage) launcherRef.current?.focus();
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
          draft={draft}
          setDraft={setDraft}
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
        onClick={() => show(!openRef.current)}
      >
        <Icon name={open ? "down" : "chat"} />
      </button>
    </div>
  );
}
