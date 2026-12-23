import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { MAX_TURN_CHARS, type FeedbackValue, type PublicConfig } from "../api/types";
import { type Chat, type ChatItem, type Notice, type Send, startFailureText } from "../chat/use-chat";
import { type Messages, statusMessage } from "../i18n/messages";
import { renderMarkdown } from "../../../src/markdown/render";
import { httpsUrl, imageUrl, useFullScreen } from "./appearance";
import { Icon, Mark } from "./icons";
import { LanguagePicker } from "./LanguagePicker";

/** How close to the end, in pixels, still counts as reading the latest message. */
const NEAR_END_PX = 48;
/** Gap between emptying the live region and writing it: a change in the same frame goes unread. */
const ANNOUNCE_DELAY_MS = 100;

type Props = {
  config: PublicConfig;
  apiOrigin: string;
  chat: Chat;
  t: Messages;
  /** The message being written: kept by the caller, since the panel goes away each time it closes. */
  draft: string;
  setDraft: (draft: string) => void;
  onClose: () => void;
  /** Starts a new conversation (in the language detected again if the visitor had picked one). */
  onRestart: () => Promise<void>;
  onPickLanguage: (language: string) => void;
};

export function Panel({ config, apiOrigin, chat, t, draft, setDraft, onClose, onRestart, onPickLanguage }: Props) {
  const { texts, brand } = config;
  const panelRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLElement>(null);
  const followRef = useRef(true);
  // False once the visitor takes the focus out of the panel: then it is not the panel's to put back.
  const holdsFocusRef = useRef(false);
  const fullScreen = useFullScreen();

  const showsField = chat.phase === "loading" || chat.phase === "ready";
  const canSend = chat.phase === "ready" && !chat.busy;
  const avatar = imageUrl(brand.avatarUrl ?? brand.logoUrl, apiOrigin);
  const privacyUrl = httpsUrl(texts.privacyUrl);
  const legalUrl = httpsUrl(texts.legalUrl);
  const poweredByUrl = httpsUrl(config.poweredBy.url);
  // A cached widget can outlive a server rolled back to a version without this field.
  const imageHosts = config.imageHosts ?? [];
  const persistence = config.conversationPersistence;
  const visitorHasWritten = chat.items.some((item) => item.kind === "user");

  // Modal where it covers the page, so the focus cannot go behind it. Switching mode needs a
  // close first, and both ways of opening move the focus: it is put back.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const focused = (panel.getRootNode() as ShadowRoot).activeElement as HTMLElement | null;
    if (panel.open) panel.close();
    if (fullScreen) panel.showModal();
    else panel.show();
    // On a screen too short for the whole panel, focusing the field would open it scrolled past
    // the AI notice: the panel takes the focus instead.
    const fits = panel.scrollHeight <= panel.clientHeight;
    (focused && panel.contains(focused) ? focused : ((fits && inputRef.current) || panel)).focus();
  }, [fullScreen]);

  const onFocusOut = (event: FocusEvent) => {
    const control = event.target as HTMLElement;
    // Looked at once the change is done: a control that is removed or disabled also loses the focus.
    queueMicrotask(() => {
      const panel = panelRef.current;
      if (!panel || !control.isConnected || control.matches(":disabled")) return;
      if (!panel.contains((panel.getRootNode() as ShadowRoot).activeElement)) holdsFocusRef.current = false;
    });
  };

  // A control that goes away with the focus on it (field, start retry) drops it on the page's
  // body, where Escape no longer reaches the widget. A focus the visitor moved elsewhere stays.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || !holdsFocusRef.current || (panel.getRootNode() as ShadowRoot).activeElement) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    (inputRef.current ?? panel).focus();
  }, [chat.phase]);

  // Layout effect: the new text and the scroll land together, so onScroll never sees them apart.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (body && followRef.current) body.scrollTop = body.scrollHeight;
  }, [chat.items]);

  /** Sends and leaves the focus on `next`: the button used is about to be disabled or removed. */
  const send = (text: string, retry?: Send, next: HTMLElement | null = inputRef.current): boolean => {
    if (!chat.send(text, retry)) return false;
    followRef.current = true;
    next?.focus();
    return true;
  };

  // Only a keyboard goes on to the field: after a tap it would open the phone's keyboard, so the
  // panel takes the focus the button holds. A browser that did not focus the button moves nothing.
  const sendQuick = (text: string, button: HTMLButtonElement) => {
    const held = (button.getRootNode() as ShadowRoot).activeElement === button;
    send(text, undefined, button.matches(":focus-visible") ? inputRef.current : held ? panelRef.current : null);
  };

  // The button goes away while the new conversation loads, so the focus is put on the field first.
  const newConversation = () => {
    void onRestart();
    setDraft("");
    followRef.current = true;
    inputRef.current?.focus();
  };

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (send(draft)) setDraft("");
  };

  return (
    <dialog
      ref={panelRef}
      class="w"
      aria-labelledby="bc-title"
      aria-describedby={chat.phase === "status" ? "bc-ai bc-status" : "bc-ai"}
      tabIndex={-1}
      onFocusIn={() => (holdsFocusRef.current = true)}
      onFocusOut={onFocusOut}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div class="w-head">
        <div class="w-head-row">
          <span class="w-av" aria-hidden="true">
            {avatar ? <img src={avatar} alt="" /> : brand.name.trim().charAt(0).toUpperCase()}
          </span>
          <div class="w-name">
            <b id="bc-title">{texts.title}</b>
            {texts.subtitle && <span>{texts.subtitle}</span>}
          </div>
          {config.languages.length > 1 && (
            <LanguagePicker languages={config.languages} current={config.language} t={t} onPick={onPickLanguage} />
          )}
          {chat.phase === "ready" && (
            <button class="w-new" type="button" aria-label={t.newConversation} title={t.newConversation} onClick={newConversation}>
              <Icon name="restart" />
            </button>
          )}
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

      <section
        class="w-body"
        ref={bodyRef}
        aria-label={t.content}
        // Focusable so the keyboard can scroll it.
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        onScroll={({ currentTarget: body }) => {
          followRef.current = body.scrollHeight - body.scrollTop - body.clientHeight <= NEAR_END_PX;
        }}
      >
        {chat.phase === "status" && chat.status ? (
          <p class="w-status" id="bc-status">
            {statusMessage(chat.status, t)}
          </p>
        ) : (
          <>
            <div class="w-privacy">
              <Icon name="shield" small />
              <p id="bc-privacy">
                {texts.privacyFirstLayer}
                {privacyUrl && (
                  <>
                    {" "}
                    <ExternalLink href={privacyUrl} t={t}>
                      {t.privacy}
                    </ExternalLink>
                  </>
                )}
                {legalUrl && (
                  <>
                    {" · "}
                    <ExternalLink href={legalUrl} t={t}>
                      {t.legal}
                    </ExternalLink>
                  </>
                )}
              </p>
            </div>
            {persistence && chat.phase === "ready" && chat.canRemember && (
              <div class="w-remember">
                <input
                  id="bc-remember"
                  type="checkbox"
                  checked={chat.remembered}
                  aria-disabled={chat.remembering ? "true" : undefined}
                  aria-describedby="bc-remember-hint"
                  onClick={(event) => {
                    // Cancel the activation itself while a change is in flight, so the visual state,
                    // the accessible state and the focus stay as they are.
                    if (chat.remembering) event.preventDefault();
                  }}
                  onChange={(event) => {
                    if (chat.remembering) return;
                    void chat.remember(event.currentTarget.checked);
                  }}
                />
                <div class="w-remember-text">
                  <label for="bc-remember">
                    <b>{t.rememberConversation}</b>
                  </label>
                  <span id="bc-remember-hint">{t.rememberHint(persistence.days)}</span>
                </div>
              </div>
            )}
            {texts.welcome.trim() && (
              <p class="msg msg-bot w-welcome">
                <Speaker name={t.assistant} />
                {texts.welcome}
              </p>
            )}
            {!visitorHasWritten && texts.buttons.length > 0 && (
              <div class="w-quick">
                {texts.buttons.map((button, index) => {
                  if (button.kind === "message") {
                    return (
                      <button key={index} type="button" disabled={!canSend} onClick={(event) => sendQuick(button.value, event.currentTarget)}>
                        {button.label}
                      </button>
                    );
                  }
                  const url = httpsUrl(button.value);
                  return url ? (
                    <ExternalLink key={index} href={url} t={t}>
                      {button.label}
                    </ExternalLink>
                  ) : null;
                })}
              </div>
            )}
            {/* Not live: it would read the visitor's own message and every partial reply. LiveRegion does it. */}
            <div class="w-log" role="log" aria-live="off" aria-label={t.conversation} aria-busy={chat.busy ? "true" : undefined}>
              {chat.items.map((item) => (
                <Item
                  key={item.id}
                  item={item}
                  imageHosts={imageHosts}
                  feedbackEnabled={config.feedbackEnabled === true}
                  t={t}
                  onRetry={(retry) => send(retry.text, retry)}
                  onRate={(id, value) => void chat.rate(id, value)}
                />
              ))}
            </div>
            {chat.phase === "loading" && <p class="w-note">{t.loading}</p>}
            {chat.phase === "failed" && (
              <div class="w-error">
                <p>{startFailureText(chat.failure, t)}</p>
                {!chat.failure.wait && (
                  <button type="button" onClick={() => void chat.start()}>
                    {t.retry}
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </section>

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
              aria-describedby={!visitorHasWritten ? "bc-privacy" : undefined}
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
              <ExternalLink href={poweredByUrl} t={t}>
                <b>{config.poweredBy.label || "BubbleChat"}</b>
              </ExternalLink>
            ) : (
              <b>{config.poweredBy.label || "BubbleChat"}</b>
            )}
          </p>
        )}
      </div>
      {/* Inside the dialog: while it is modal, the rest of the page is not read. */}
      <LiveRegion notice={chat.notice} />
    </dialog>
  );
}

/** The widget's only live region; mounted for as long as the panel, whatever it shows. */
function LiveRegion({ notice }: { notice: Notice | null }) {
  const regionRef = useRef<HTMLOutputElement>(null);
  useEffect(() => {
    const region = regionRef.current;
    // A notice already read is not repeated when the panel is closed and reopened.
    if (!region || !notice || notice.spoken) return;
    region.textContent = "";
    const timer = setTimeout(() => {
      region.textContent = notice.text;
      notice.spoken = true;
    }, ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  return <output ref={regionRef} class="sr-only w-live" aria-live="polite" />;
}

function ExternalLink({ href, t, children }: { href: string; t: Messages; children: ComponentChildren }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span class="sr-only"> {t.newTab}</span>
    </a>
  );
}

/** Who wrote a message, for readers that cannot see its side and colour. */
function Speaker({ name }: { name: string }) {
  return <span class="sr-only">{name} </span>;
}

function Item({
  item,
  imageHosts,
  feedbackEnabled,
  t,
  onRetry,
  onRate,
}: {
  item: ChatItem;
  imageHosts: string[];
  feedbackEnabled: boolean;
  t: Messages;
  onRetry: (retry: Send) => void;
  onRate: (id: number, value: FeedbackValue) => void;
}) {
  if (item.kind === "user") {
    return (
      <p class="msg msg-me">
        <Speaker name={t.you} />
        {item.text}
      </p>
    );
  }
  if (item.kind === "error") {
    const { retry } = item;
    return (
      <div class="w-error">
        <p>{item.text}</p>
        {retry !== undefined && (
          <button type="button" onClick={() => onRetry(retry)}>
            {t.retry}
          </button>
        )}
      </div>
    );
  }
  return (
    <div class="msg msg-bot">
      <Speaker name={t.assistant} />
      {item.streaming && !item.text.trim() ? (
        <span class="w-note">{t.typing}</span>
      ) : (
        item.text.trim() && (
          // renderMarkdown escapes the text: this is the widget's only HTML injection.
          <div class="w-md" dangerouslySetInnerHTML={{ __html: renderMarkdown(item.text, t, { hosts: imageHosts, pending: item.streaming }) }} />
        )
      )}
      {item.waiting && item.text.trim() && <span class="w-note">{t.typing}</span>}
      {item.incomplete && <span class="w-note">{t.incomplete}</span>}
      {feedbackEnabled && !item.streaming && item.ref && (
        <div class="w-feedback">
          <fieldset class="w-feedback-group" aria-label={t.feedbackGroup}>
            <button
              type="button"
              aria-label={t.feedbackHelpful}
              title={t.feedbackHelpful}
              aria-pressed={item.feedback === "positive"}
              aria-disabled={item.feedbackSaving || item.feedbackError === "unavailable" || undefined}
              onClick={() => onRate(item.id, "positive")}
            >
              <Icon name="thumbUp" />
            </button>
            <button
              type="button"
              aria-label={t.feedbackNotHelpful}
              title={t.feedbackNotHelpful}
              aria-pressed={item.feedback === "negative"}
              aria-disabled={item.feedbackSaving || item.feedbackError === "unavailable" || undefined}
              onClick={() => onRate(item.id, "negative")}
            >
              <Icon name="thumbDown" />
            </button>
          </fieldset>
          {item.feedbackError && (
            <span class="w-note">{item.feedbackError === "unavailable" ? t.feedbackUnavailable : t.feedbackError}</span>
          )}
        </div>
      )}
    </div>
  );
}
