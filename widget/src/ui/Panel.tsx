import { useEffect, useRef, useState } from "preact/hooks";
import { MAX_TURN_CHARS, type PublicConfig } from "../api/types";
import type { Chat, ChatItem } from "../chat/use-chat";
import { type Messages, statusMessage } from "../i18n/messages";
import { renderMarkdown } from "../../../src/markdown/render";
import { httpsUrl, imageUrl } from "./appearance";
import { Icon, Mark } from "./icons";

type Props = {
  config: PublicConfig;
  apiOrigin: string;
  chat: Chat;
  t: Messages;
  onClose: () => void;
};

export function Panel({ config, apiOrigin, chat, t, onClose }: Props) {
  const { texts, brand } = config;
  const panelRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState("");

  const showsField = chat.phase === "loading" || chat.phase === "ready";
  const canSend = chat.phase === "ready" && !chat.busy;
  const avatar = imageUrl(brand.avatarUrl ?? brand.logoUrl, apiOrigin);
  const privacyUrl = httpsUrl(texts.privacyUrl);
  const legalUrl = httpsUrl(texts.legalUrl);
  const poweredByUrl = httpsUrl(config.poweredBy.url);
  const visitorHasWritten = chat.items.some((item) => item.kind === "user");

  useEffect(() => {
    const panel = panelRef.current;
    (inputRef.current ?? panel)?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    panel?.addEventListener("keydown", onKeyDown);
    return () => panel?.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // A field that disappears with the focus inside (bot paused, start failed, 409)
  // would drop it on the page's body, where Escape no longer reaches the panel.
  useEffect(() => {
    const panel = panelRef.current;
    const root = panel?.getRootNode() as ShadowRoot | Document | undefined;
    if (!showsField && panel && !panel.contains(root?.activeElement ?? null)) panel.focus();
  }, [showsField]);

  useEffect(() => {
    const body = bodyRef.current;
    if (body) body.scrollTop = body.scrollHeight;
  }, [chat.items]);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (chat.send(draft)) setDraft("");
  };

  return (
    <dialog ref={panelRef} class="w" open aria-labelledby="bc-title" aria-describedby="bc-ai" tabIndex={-1}>
      <div class="w-head">
        <div class="w-head-row">
          <span class="w-av" aria-hidden="true">
            {avatar ? <img src={avatar} alt="" /> : brand.name.trim().charAt(0).toUpperCase()}
          </span>
          <div class="w-name">
            <b id="bc-title">{texts.title}</b>
            {texts.subtitle && <span>{texts.subtitle}</span>}
          </div>
          <button class="w-x" type="button" aria-label={t.close} onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        {/* AI Act art. 50: always visible, never hideable by configuration. */}
        <p class="w-ai" id="bc-ai">
          <span class="w-tag">
            <Icon name="bot" small />
            {t.ai}
          </span>{" "}
          <span class="w-ai-text">{texts.aiNotice.trim() || t.aiNotice}</span>
        </p>
      </div>

      <div class="w-body" ref={bodyRef}>
        {chat.phase === "status" && chat.status ? (
          <output class="w-status">{statusMessage(chat.status, t)}</output>
        ) : (
          <>
            <div class="w-privacy">
              <Icon name="shield" small />
              <p>
                {texts.privacyFirstLayer}
                {privacyUrl && (
                  <>
                    {" "}
                    <a href={privacyUrl} target="_blank" rel="noopener noreferrer">
                      {t.privacy}
                    </a>
                  </>
                )}
                {legalUrl && (
                  <>
                    {" · "}
                    <a href={legalUrl} target="_blank" rel="noopener noreferrer">
                      {t.legal}
                    </a>
                  </>
                )}
              </p>
            </div>
            <p class="msg msg-bot">{texts.welcome}</p>
            {!visitorHasWritten && texts.buttons.length > 0 && (
              <div class="w-quick">
                {texts.buttons.map((button, index) => {
                  if (button.kind === "message") {
                    return (
                      <button key={index} type="button" disabled={!canSend} onClick={() => chat.send(button.value)}>
                        {button.label}
                      </button>
                    );
                  }
                  const url = httpsUrl(button.value);
                  return url ? (
                    <button key={index} type="button" onClick={() => window.open(url, "_blank", "noopener,noreferrer")}>
                      {button.label}
                    </button>
                  ) : null;
                })}
              </div>
            )}
            <div class="w-log" aria-live="polite" aria-busy={chat.busy ? "true" : undefined}>
              {chat.items.map((item) => (
                <Item key={item.id} item={item} t={t} onRetry={(text) => chat.send(text, item.id)} />
              ))}
            </div>
            {chat.phase === "loading" && <p class="w-note">{t.loading}</p>}
            {chat.phase === "failed" && (
              <div class="w-error" role="alert">
                <p>{t.startError}</p>
                <button type="button" onClick={() => void chat.start()}>
                  {t.retry}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      <div class="w-foot">
        {showsField && (
          <form class="w-input" onSubmit={submit}>
            <label class="sr-only" for="bc-input">
              {t.message}
            </label>
            {/* readOnly, not disabled, while replying: a disabled field drops the focus. */}
            <input
              ref={inputRef}
              id="bc-input"
              value={draft}
              onInput={(event) => setDraft(event.currentTarget.value)}
              placeholder={texts.inputPlaceholder}
              maxLength={MAX_TURN_CHARS}
              autocomplete="off"
              readOnly={!canSend}
              aria-disabled={!canSend}
            />
            <button class="w-send" type="submit" aria-label={t.send} disabled={!canSend}>
              <Icon name="send" />
            </button>
          </form>
        )}
        {config.poweredBy.show && (
          <p class="w-pow">
            {t.poweredBy}
            <Mark />
            {poweredByUrl ? (
              <a href={poweredByUrl} target="_blank" rel="noopener noreferrer">
                <b>{config.poweredBy.label || "BubbleChat"}</b>
              </a>
            ) : (
              <b>{config.poweredBy.label || "BubbleChat"}</b>
            )}
          </p>
        )}
      </div>
    </dialog>
  );
}

function Item({ item, t, onRetry }: { item: ChatItem; t: Messages; onRetry: (text: string) => void }) {
  if (item.kind === "user") return <p class="msg msg-me">{item.text}</p>;
  if (item.kind === "error") {
    return (
      <div class="w-error">
        <p>{item.text}</p>
        <button type="button" onClick={() => onRetry(item.retry)}>
          {t.retry}
        </button>
      </div>
    );
  }
  return (
    <div class="msg msg-bot">
      {item.streaming && !item.text ? (
        <span class="w-note">{t.typing}</span>
      ) : (
        // renderMarkdown escapes the text: this is the widget's only HTML injection.
        <div class="w-md" dangerouslySetInnerHTML={{ __html: renderMarkdown(item.text) }} />
      )}
      {item.incomplete && <span class="w-note">{t.incomplete}</span>}
    </div>
  );
}
