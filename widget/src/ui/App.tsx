import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { WidgetApi } from "../api/client";
import type { PublicConfig } from "../api/types";
import { createSessionStore } from "../chat/session-store";
import { useChat } from "../chat/use-chat";
import { messagesFor } from "../i18n/messages";
import { coatAccent, useColorScheme } from "./appearance";
import { Icon } from "./icons";
import { Panel } from "./Panel";

type Props = {
  config: PublicConfig;
  api: WidgetApi;
  apiOrigin: string;
  /** Session and turn language, already fitted to `config.languages`. */
  language: string;
};

export function App({ config, api, apiOrigin, language }: Props) {
  const t = messagesFor(language);
  const scheme = useColorScheme(config.theme);
  const accent = coatAccent(config.style.accent);
  const store = useMemo(() => createSessionStore(config.appearanceId), [config.appearanceId]);
  const chat = useChat({ api, store, appearanceId: config.appearanceId, language, t });
  const [open, setOpen] = useState(false);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const toggle = () => {
    // Nothing is stored or read from storage until this first click.
    if (!open && chat.phase === "idle") void chat.start();
    setOpen(!open);
  };

  const close = useCallback(() => setOpen(false), []);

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
      {open && <Panel config={config} apiOrigin={apiOrigin} chat={chat} t={t} onClose={close} />}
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
