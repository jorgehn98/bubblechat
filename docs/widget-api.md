# Widget API

The embeddable widget (`/widget.js`) talks to its BubbleChat instance through five JSON endpoints under `/api/widget/`. This page is the contract for people embedding the widget and for anyone implementing the server side. The TypeScript types live in [`widget/src/api/types.ts`](../widget/src/api/types.ts); this document mirrors them. Changes to the contract go through the project coordinator.

## Embedding

```html
<script src="https://<instance>/widget.js" data-appearance="<appearanceId>" async></script>
```

The widget derives the API base URL from the origin of its own `<script src>`, so the same snippet works on any instance. It mounts once per page even if the script is included twice, inside a Shadow DOM attached to `document.body`, so the host page's CSS does not reach its contents. On the `<bubblechat-widget>` element itself, the widget protects the properties that would break its fixed position or its stacking. It leaves `display` to the page: `bubblechat-widget { display: none }` hides the widget on purpose (on a checkout, for example).

On a page with a nonce-based Content Security Policy, give the script the page's nonce (`<script nonce="…" src=…>`): the widget puts the same nonce on the `<style>` of its shadow root, which such a policy would otherwise block. Without a nonce on the script, the style has none.

A single-page app that takes the widget away fires `bubblechat:unmount` on the `<bubblechat-widget>` element before removing it: the widget unmounts its tree, so its listeners (such as the `matchMedia` ones for the colour scheme and the full-screen layout) do not outlive it. A turn still in progress is aborted, as when the visitor closes the page: the server stores the answer so far as incomplete, and the next mount shows it when it resumes the conversation. A host removed while the widget still loads its config mounts nothing. The panel's «Probar» view does both.

## JavaScript API

The page can control the widget and hear what it does through the `<bubblechat-widget>` element: methods on it and events that bubble from it. There is no global object and no queue for calls made before the script loads.

### Methods

Once the widget is ready, the element has these methods. Each returns a boolean synchronously: whether the order was accepted.

| Method | Does | Needs a click or key press of the visitor |
| --- | --- | --- |
| `open()` | Opens the chat, exactly as the launcher does (the session starts and the focus goes to the panel). `true` if it is open, also when it already was; without the visitor's gesture `false`, even then. | Yes |
| `close()` | Closes the chat. Always `true`. If the focus is on the page (the page's own button), it stays there. | No |
| `toggle()` | `close()` when open, `open()` when closed. | Only when it opens |
| `send(text)` | Sends `text` as the visitor's message, as a welcome button of kind `message` does: it opens the chat if needed, waits for the conversation to be ready and sends it. `false` for a text that is empty or longer than 2000 characters after `trim()`, while a reply is coming or another `send` waits, and when the chat cannot take messages (bot not active, failed start); after a bot that was not active, opening the chat again asks for its status. `true` means accepted for sending, not delivered: delivery shows as `bubblechat:conversation-started` for the first message. A message still waiting is dropped if the visitor closes the chat or the conversation cannot start. | Yes |
| `isOpen()` | Whether the chat is open. | No |

```js
document.querySelector("#talk-to-us").addEventListener("click", () => {
  document.querySelector("bubblechat-widget")?.open?.();
});
```

**The visitor's gesture.** Opening the chat creates the session and stores its token, and nothing may be stored before the visitor opens the chat (see [Widget rules](#widget-rules)). So `open()`, `toggle()` when it would open and `send()` act only inside a click or a key press of the visitor: the browser's transient user activation (`navigator.userActivation.isActive`), checked when the method is called. Called without one (on load, from a timer or after an `await` that outlived the activation), they do nothing, return `false` and write a warning in the console: no session is created and nothing is stored. The activation of a click lasts as long as the browser says, also for a short timer or `await` right after it: those may still work, a long one does not. A browser without `navigator.userActivation` (Safari before 16.4) is refused the same way. The activation lasts a few seconds after any click or key press on the page, whichever control it was on, so it is a barrier against opening without the visitor, not a proof that the visitor wanted the chat.

### Events

The widget fires `CustomEvent`s on its element with `bubbles: true`, so the page can listen on `window` or `document`, and can do it before the script loads.

| Event | When |
| --- | --- |
| `bubblechat:ready` | Once per mount, when the config loaded and the launcher shows, also with the bot paused or out of service. Not fired if the config does not load. The methods exist from then on. |
| `bubblechat:opened` | Every time the chat opens: launcher, proactive bubble, method. Opening it by any of them also uses up the proactive bubble. |
| `bubblechat:closed` | Every time it closes: ×, Escape, launcher, method. |
| `bubblechat:conversation-started` | The server accepted (`200` on `turn`) the first visitor message of a conversation. Not for a resumed conversation that already has visitor messages (a reload in the same tab); again with the first message after «New conversation», or of the new conversation that an expired session opens. Opening the chat without writing is not a conversation. |
| `bubblechat:contact-saved` | The server created the conversation's contact (lead) in a turn that ended cleanly, as the epilogue of `turn` says. At most once per conversation; a later correction of the contact does not fire it. If that turn fails (a cut, «New conversation», the visitor leaves) the page does not hear of it, though the lead is saved and shows in the panel. Needs an instance whose `turn` sends the epilogue. |

Every event has `detail` = `{ appearanceId, language }`, the language being the interface's when the event goes out, and nothing else: no visitor text, no contact data and no conversation, lead or session id.

**Lifecycle.** Before `ready` the methods do not exist, so call them as `widget?.open?.()`. After `bubblechat:unmount` (see [Embedding](#embedding)) the methods are gone from the element and no event is fired, not even for the turn the unmount cut. The panel's «Probar» view fires the events too; nobody listens there.

**Sending them to analytics.** The widget loads and calls nothing of third parties. Forwarding an event is the page's code, under the page's consent banner (see the privacy note below):

```js
// Google Analytics 4
window.addEventListener("bubblechat:conversation-started", () => gtag("event", "chat_conversation_started"));
window.addEventListener("bubblechat:contact-saved", () => gtag("event", "generate_lead", { method: "chat" }));

// Meta pixel
window.addEventListener("bubblechat:contact-saved", () => fbq("track", "Lead"));

// Google Tag Manager
for (const name of ["conversation-started", "contact-saved"]) {
  window.addEventListener(`bubblechat:${name}`, () => (window.dataLayer ||= []).push({ event: `bubblechat_${name.replaceAll("-", "_")}` }));
}
```

Two measurement traps: a page button that calls `send()` starts a conversation with a single click, so it counts as one; and a single-page app must add these listeners once, not on every route or remount, or the same conversion is counted several times.

**Privacy.** Sending these events to analytics or advertising is processing by the site, which needs its own legal basis and, for cookies or similar identifiers, the visitor's consent; the widget does not do it ([docs/legal/textos-privacidad-en-capas.md](legal/textos-privacidad-en-capas.md), §5).

## CORS

Every `/api/widget/*` route requires an `Origin` header that the appearance authorizes. A request without `Origin` gets `403` with `origin_denied`. On `config` and `session`, an `Origin` that is present but not authorized also gets `403 origin_denied` without CORS. On the routes that carry a session token (`history`, `persistence`, `turn`, `feedback`), a present but unauthorized `Origin` gets the same `401 unauthorized`, with CORS headers echoing it, as a missing or invalid token: the answer never reveals whether the token was valid.

- Preflight `OPTIONS` answers `204` with `Access-Control-Allow-Origin` (the request origin echoed), `Access-Control-Allow-Methods: GET, POST, OPTIONS`, `Access-Control-Allow-Headers: Authorization, Content-Type`, `Access-Control-Max-Age` and `Vary: Origin`.
- Every response to an authorized origin, errors included, carries `Access-Control-Allow-Origin` (echoed), `Vary: Origin` and `Access-Control-Expose-Headers: Retry-After, X-BubbleChat-Message-Ref`.

The routes that carry a token (`history`, `persistence`, `turn`, `feedback`) and the per-IP `429` of `config` and `session` answer before the origin can be authorized, so their `400`, `401`, authenticated `403 forbidden` and `429` also echo the request's `Origin`: their body is generic and the widget has to read a `401` to drop a dead session. `403 origin_denied` (a missing `Origin`, an origin refused on a route without a token, or an unknown appearance) never carries CORS headers. Neither do the other answers given before the origin is authorized: the `400 invalid` of `session` when the body is not a JSON object or is over 16 KB, a `500` of `config` or `session` at that point, and the `404` of an unknown route.

### The instance's own origin («Probar»)

The origin of `BUBBLECHAT_PUBLIC_URL`, where the panel lives, is never an allowed site origin, even if an appearance lists its host. The panel's «Probar» view loads the real widget there, and a request from that origin is served only when it carries a valid panel session (the Better Auth cookie) of a user who may see the appearance in the panel: the admin, or a user of the client that owns it. Otherwise it gets the same `403 origin_denied` as a foreign origin, and an appearance of another client is answered like an unknown one (decision [0019](decisions/0019-panel-probar-widget-real.md)).

- A request is from the panel when its `Origin` is exactly that origin or, since a browser sends no `Origin` on a same-origin GET, when it has none and `Sec-Fetch-Site` is `same-origin`. The panel's `Origin` with any other `Sec-Fetch-Site` is refused like a missing one; with no `Sec-Fetch-Site` at all it counts as the panel's, and the panel session decides.
- Only that exact origin. Opened on an alias of the instance (another domain for the same service, such as a `*.up.railway.app` domain next to the custom one), the config read may still pass (a same-origin GET carries no `Origin`), but the session `POST` carries the alias's `Origin`, is judged as a site's by the appearance's domains and refused with `403 origin_denied`: the launcher may show, but no conversation starts.
- A session opened there is a **test** session: its conversation is listed in the panel with a «Test» label and left out of the counts and the analysis, and its spend is real. Its token works only from the panel with such a session; it gets `401` on any site, even one the appearance authorizes, and a site's token gets `401` in the panel.
- The limits, the status and the answers are those of any visitor.

`Access-Control-Expose-Headers: Retry-After, X-BubbleChat-Message-Ref` is part of the contract: without it the browser hides `Retry-After` from a cross-origin `fetch`, so the widget cannot tell the visitor when to try again after a `429`, and hides the opaque reference a turn returns for rating its answer.

## Errors

Every error is JSON:

```ts
type ApiErrorBody = {
  error: { code: ApiErrorCode; message?: string };
  status?: PublicStatus; // only on not_active (409)
  attempt?: number; // only on retry_required (409): the last attempt accepted
  answer?: { text: string; ref?: string }; // only on retry_required, when an incomplete answer is stored
};
```

| Code | HTTP | When |
| --- | --- | --- |
| `invalid` | 400 | Malformed body or parameters, or turn text empty or longer than 2000 characters (JavaScript `.length`, UTF-16 code units, after `trim()`). |
| `unauthorized` | 401 | Bearer token missing, unknown, expired or issued for another appearance. |
| `origin_denied` | 403 | `Origin` missing or not authorized, or the appearance does not exist. Both cases get the same answer so appearance ids cannot be enumerated from foreign origins. Never carries CORS headers. |
| `forbidden` | 403 | The authenticated operation is not allowed for this session or appearance (for example, asking to extend persistence for a test session or an appearance without the option). Carries the CORS headers of the authenticated route. |
| `not_found` | 404 | Unknown route, or a resource behind a valid token. |
| `not_active` | 409 | The appearance is not accepting messages; `status` sits next to `error`. |
| `in_progress` | 409 | Only for a `turn` with `sendId`: another turn of the conversation is running, of this send or of another. `Retry-After: 2`. |
| `retry_required` | 409 | Only for a `turn` with `sendId`: this attempt was accepted before and left no whole answer. `attempt` and, if there is one, `answer` sit next to `error`. |
| `superseded` | 409 | Only for a `turn` with `sendId`: the send has no whole answer and the visitor has asked something else since. |
| `rate_limited` | 429 | Too many requests; `Retry-After` says how many seconds to wait. |
| `internal` | 500 | Unexpected server error. |

`message` is optional and meant for developers, never shown as the reason for a status. Visitor-facing text comes from `status.message`.

## Endpoints

### `GET /api/widget/config?a=<appearanceId>&lang=<bcp47>[,<bcp47>…]`

Public configuration of an appearance. It creates and stores nothing. `lang` holds one language tag or a comma-separated list of candidates in order of preference (the widget sends `<html lang>` first, then the browser's languages, with the visitor's own choice ahead of them after a reload; see [Widget rules](#widget-rules)). The server reads at most the first 8 and skips empty ones and ones over 35 characters, so a long or malformed list never breaks the answer. The first candidate that matches one of the bot's active languages wins, exactly or by its primary subtag (`en-GB` → `en`), case-insensitively and with `_` read as `-`; order is preference, so `fr-CA,en` gives `fr`. If none matches, the bot's default language. A single value behaves as it always did. The texts come back in that language.

The languages are the bot's, chosen by the admin from a closed catalogue: `es`, `en`, `fr`, `pt`, `de`, `it`. Every text of the configuration exists in each of them: those the client did not edit for a language are its defaults.

```ts
type PublicConfig = {
  appearanceId: string;
  language: string;    // the chosen language: send it as `language` to /session and /turn
  languages: string[]; // the bot's active languages: the default first, then the rest in catalogue order
  theme: "light" | "dark" | "auto";
  style: {
    accent: string;    // "#rrggbb" (six hex digits); anything else means a neutral accent
    radius: "sm" | "md" | "lg";
    position: "right" | "left";
    density?: "comfortable" | "compact";
  };
  brand: { name: string; logoUrl?: string; avatarUrl?: string };
  texts: {
    launcherLabel: string;     // the launcher's accessible name; never empty (the appearance's text for the language, or a default)
    title: string;
    subtitle?: string;
    aiNotice: string;          // never empty
    privacyFirstLayer: string; // shown before the first message
    privacyUrl?: string;
    legalUrl?: string;
    welcome: string;
    inputPlaceholder: string;  // never empty (the appearance's text for the language, or a default)
    proactiveMessage: string;   // never empty; the proactive bubble's text for the language
    buttons: { label: string; kind: "message" | "link"; value: string }[];
  };
  imageHosts: string[]; // the only hosts whose images the widget loads in an answer (exact, lowercase, no port); usually empty
  feedbackEnabled: boolean; // whether to show thumbs up/down under each stored assistant answer; the bot's setting, off by default
  poweredBy: { show: boolean; label?: string; url?: string };
  // Present only when the appearance allows persistent conversations (APP-D19); absent in the panel's Try view.
  conversationPersistence?: { days: number };
  proactive: { enabled: boolean; trigger: "after_delay" | "idle"; delaySeconds: number }; // off by default
  status: PublicStatus;
};

type PublicStatus = {
  state: "active" | "paused" | "unavailable" | "limit_reached";
  message?: string; // localized for the visitor, never the internal reason
};
```

Style values are bounded to the design tokens by the server. `accent` must be exactly `#rrggbb` (`^#[0-9a-fA-F]{6}$`): the widget writes it into an inline style, so it treats any other value (shorthand `#abc`, color names, empty) as neutral instead of failing.

### `POST /api/widget/session`

Called only when the visitor opens the chat for the first time in the tab.

```ts
type SessionRequest = { appearanceId: string; language: string };
type SessionResponse = { token: string | null; expiresAt: string | null; status: PublicStatus };
```

`token` is opaque and `expiresAt` is an ISO 8601 timestamp. It is always 24 hours after opening, even when the appearance enables conversation persistence; extending it is a separate, visitor-initiated operation (`POST /api/widget/persistence`). When `status.state` is not `active` there is no session: `token` and `expiresAt` are `null` and the widget shows `status.message`. It asks again each time the visitor reopens the chat, so a bot that is active by then starts without a page reload.

### `POST /api/widget/persistence`

Header `Authorization: Bearer <token>`. Asks the server to change the session lifetime after the visitor's opt-in gesture; it is the only way a session becomes 30 days. The control is shown by the widget only when `config.conversationPersistence` is present (never in the panel's Try view).

```ts
type PersistenceRequest = { remember: boolean };
type PersistenceResponse = { expiresAt: string }; // ISO 8601
```

- `remember: true` sets `expiresAt` to 30 days from the conversation's start (`created_at + 30 days`); `remember: false` shortens it back to the normal 24 hours from the conversation's start (`created_at + 24 hours`). It is fixed, never sliding: repeating the call, or unticking and ticking again, rewrites the same fixed instant and never extends it. When shortening puts the 24-hour expiry in the past, the session expires immediately and later authenticated calls get `401`; the operation itself still answers `200` with that past `expiresAt`. A token that is already expired on arrival gets `401` at authentication, so it cannot be shortened or lengthened over HTTP; only the core channel can record a shortening if the session expires between authentication and the update. An expired session can never be lengthened again: a late `remember: true` that passes authentication before the session expires (or another tab shortens it) is refused by the channel and the route answers `401`.
- Only an authenticated visitor session is accepted. A test session always gets `403 forbidden` with CORS. `remember: true` also requires the appearance to have `conversationPersistence` (otherwise `403 forbidden` with CORS); `remember: false` is always allowed for a visitor session, even if the appearance has disabled the option, so consent can be withdrawn. A missing, invalid, expired or foreign token, a token used on an origin its appearance does not authorize, or a test token used from a site gets `401 unauthorized` with CORS; a request with no `Origin` gets `403 origin_denied` without CORS. Request bodies are limited to 16 KB and `remember` must be a boolean (`400 invalid`). The request counts towards the per-IP cheap-read budget like the other widget routes.

### `GET /api/widget/history[?lang=<bcp47>]`

Header `Authorization: Bearer <token>`. Resumes the conversation in the same tab. `lang` is optional and read as in `/config`: the language `status.message` comes in. The widget sends its interface's language when it resumes, since the visitor may have changed it; without `lang` it is the language the conversation was opened in.

```ts
type HistoryResponse = {
  messages: {
    role: "user" | "assistant";
    text: string;
    at: string; // ISO 8601
    complete: boolean;
    ref?: string; // opaque reference of a stored assistant answer (rating it); absent for visitor messages and older answers
    feedback?: "positive" | "negative"; // the visitor's current rating; absent when there is none
    sendId?: string; // the send a question and its answer belong to; absent for messages sent without one
    attempt?: number; // only on the question of a send: the last attempt accepted
  }[];
  status: PublicStatus;
};
```

`complete` is `false` for an assistant answer that was stored cut short (the failures listed under `turn`), and `true` for every other message. The widget marks an incomplete answer on reload exactly as it does live. When the last message is the visitor's, the answer never came (the page was left before its first word) or is still on its way for another tab; then, and when the last answer is incomplete and has a `sendId`, the widget says the reply could not be received and offers the retry described under `turn`. `ref`, `feedback`, `sendId` and `attempt` are additive: clients that do not know them ignore them. The list holds the newest messages, up to 100 and 100,000 characters; when the last one is an incomplete answer that fills it alone, the question of its send comes too, so the send can be retried.

### `POST /api/widget/turn`

Header `Authorization: Bearer <token>`.

```ts
type TurnRequest = {
  text: string;      // 1 to 2000 after trim(), counted as JavaScript .length (UTF-16 code units)
  language: string;
  epilogue?: true;   // ask for the epilogue at the end of a whole answer (below); any other value is not asking
  sendId?: string;   // 32 lowercase hexadecimal characters, new for each message of the visitor
  attempt?: number;  // from 1; goes with sendId, both or neither
};
```

**Repeating a send.** A client that does not know how a request ended repeats it with the same `sendId` and `attempt`, and gets what happened to it. Repeating never stores the question twice and never generates a second answer; only a higher `attempt` does, so send one only when the visitor asks for it. An `attempt` or a `sendId` that is malformed, or that comes alone, is `400 invalid`. The first row that applies, for this conversation:

| The send | Answer |
| --- | --- |
| Another turn of the conversation is running, of this send or not, or a copy of a send is being looked up at that very moment | `409 in_progress` with `Retry-After: 2` |
| It was stored with another `text` (compared after `trim()`) | `400 invalid` |
| It has its whole answer, whatever the `attempt` | `200` with the stored answer and its `X-BubbleChat-Message-Ref`, without an epilogue. It spends no turn, and works with the bot paused or at its cap |
| The conversation does not have it | Stores the question with that `attempt` and answers |
| No answer or an incomplete one, and the visitor has asked something else since | `409 superseded` |
| No answer or an incomplete one, and the `attempt` is not higher than the last one accepted | `409 retry_required`, which spends nothing |
| No answer or an incomplete one, and a higher `attempt` | Accepts the attempt and answers, without storing the question again |

```json
{ "error": { "code": "retry_required" }, "attempt": 1, "answer": { "text": "We open at", "ref": "…" } }
```

- An attempt is used up when it is accepted, also if it then fails or says nothing; a copy never spends a turn of the session. One refused by a limit (`429`) or the bot's status (`not_active`) is not: the same `attempt` works later.
- An incomplete answer stays until another attempt has text, and is then replaced, even by another incomplete one: it gets a new `ref` and loses its rating, and the old `ref` is unknown to `/feedback`. A whole answer is never replaced.
- The body of a send never has U+0000 or U+001E of the model's, with `epilogue` or without it, the original, its repetitions and `answer.text` alike. An answer with no text once they are removed is a failed attempt (`500`) and is not stored.
- Without `sendId` nothing of this applies: every request is a new message, and one sent while a turn runs, or in the milliseconds a send is being looked up, gets `429`. A server that predates the fields ignores them.

Errors are reported before the stream starts, with the codes above; `not_active` includes `status`.

On success the response is `200` with `Content-Type: text/plain; charset=utf-8`, `Cache-Control: no-store, no-transform`, `X-Accel-Buffering: no` and `X-BubbleChat-Message-Ref: <32 base64url characters>`. The reference is generated by the server for the assistant message this turn is about to store; it is the same value `/history` returns as `ref` once the answer is stored, and the widget sends it back to `/feedback` to rate the answer. `no-transform` and `X-Accel-Buffering` keep reverse proxies and compression middleware from buffering the stream, which would turn it into one late block. The body is the assistant's answer in limited Markdown, sent in chunks as it is generated (a URL goes out whole, once it ends); the widget renders it progressively. The reference header is additive; an old widget ignores it.

**Epilogue.** A request with `epilogue: true` may get, after a whole answer and right before the clean close, the character U+001E (record separator) followed by one JSON object in UTF-8, and then the end of the body. Today its only key is `contact: "created"`, sent when the turn created the conversation's contact (the first time it is saved; a later correction does not send it again):

```text
Thanks, I have your details.\u001E{"contact":"created"}
```

- With nothing to say, nothing is written, not even the separator. An answer that ends in error (see below) never has one, even if the contact was created in that turn.
- When the epilogue is asked for, the server removes every U+001E the model writes from the body, so the only one there starts the epilogue; an answer left with no text once they are removed is treated like one without any text, never closed cleanly. The stored answer, and what `history` returns, keep the model's text as written.
- Without `epilogue: true` there is no separator, and nothing is removed from the body unless the request has a `sendId` (see [Repeating a send](#post-apiwidgetturn)). A server that predates the field ignores it and never sends one.
- The epilogue is a signal for the client, never part of the answer: a client that asks for it must cut it off before it renders, announces or keeps anything, and must ignore the keys it does not know, so later versions can add their own.

If generation fails midway, or the provider cuts the answer short (the output token limit, a content filter), the server must **abort** the response (reset the connection or error the stream), never end it with a clean close: a clean end is indistinguishable from a complete answer, so the visitor would see a truncated reply as finished. It treats the same way a `200` whose stream ends without any text or with only spaces, and stores no answer for it. It does not cut a reply that is slow or goes quiet: a model that reasons can take minutes before its first word, and the widget waits for it (owner decision of 2026-12-10, which replaces the earlier cut after 30 seconds without text). Only a failed request or a broken stream ends a turn, and the visitor can always leave a hung reply with «New conversation». The server always stores the visitor's message before answering, so a failed turn never loses it, and it stores the answer so far (incomplete) when the connection breaks.

**What the widget does with each end.** Every message of the visitor gets a `sendId` (from `crypto.getRandomValues`, since a page served over `http` has no `randomUUID`) and starts at `attempt` 1. The widget never compares texts or times to guess what became of a message: it repeats the send and shows what the server says.

| What happened | What the visitor sees |
| --- | --- |
| A cut, a failed request, a `5xx` or an answer without text | The same attempt is repeated once, at once, while the chat goes on typing. If the message had not arrived, that delivers it |
| `200` | The answer: a new one, or the one already stored |
| `in_progress` | It goes on typing and asks again after 2, 4, 8 and then every 15 seconds, until there is another answer, the visitor starts a new conversation or the widget is taken away |
| `retry_required` | What there is of the answer (the server's `answer`, or what had arrived), marked incomplete, a notice that the reply could not be received and «Retry» |
| `superseded` | The conversation read again from `history`, with what was asked in another tab. If it cannot be read, the notice, with the wait if there is one, and «Retry» |
| The repetition fails as well | The same notice and «Retry». It never says that the message was not sent or that there is no answer, because it cannot know |
| `429` | The wait and «Retry» |
| `401` | The token is dropped at once and never sent again, a new session opens and the same `sendId` goes to it. Only that question and what there is of its reply stay on screen. After a cut, a `5xx` or an `in_progress` of the same press, or if the new token is refused too, what there is of the answer stays with the notice, and the new session waits for «Retry». If no session can be opened, the question and what there is of its answer stay too, with why and «Retry» |

«Retry» never repeats the question. It always asks for the attempt after the last one sent, or after the last one the server has named, whether or not anybody knows what became of that one: the server gives the whole answer if there is one, says `in_progress` while it is being written, and otherwise answers once. Nothing but the press asks for another attempt, so in a conversation one press never generates two answers, not even when the browser sends copies of the request on its own. A session that expires is the exception: if the connection drops while an answer is being prepared, the browser itself sends the request again and the session has expired in between, all the widget sees is a `401`, and the message goes to the new conversation. The incomplete answer stays on screen until the first text of the one that replaces it, also when the retry fails or gets a `429`. A question stored without a `sendId` is retried as a new message, and an incomplete answer without one has no retry after a reload.

The widget keeps no visitor text in the browser, so a message that never reached the server is lost if the page is reloaded before «Retry» delivers it. A retry may repeat what a tool had done in the attempt that was cut; without the press that happens only in the exception above, a session that expires. A server that predates `sendId` ignores it and takes the repetition of a cut turn for a new message.

### `POST /api/widget/feedback`

Header `Authorization: Bearer <token>`.

```ts
type FeedbackRequest = { ref: string; value: "positive" | "negative" | null };
type FeedbackResponse = { value: "positive" | "negative" | null };
```

Rates one stored assistant message of the token's conversation, identified by the opaque `ref` returned by `/turn` or `/history`. `null` removes the current rating. The same value again is idempotent and does not move the stored `feedbackAt` timestamp; changing the value updates it; the widget enables this only when `config.feedbackEnabled` is `true`. The route requires an authorized `Origin`, a valid session token and a JSON object body (at most 16 KB), and spends one cheap read from the same budget as `history` and `config` (no turn is consumed). On success it answers `200` with `{ value }`. An unknown `ref`, a message of another conversation or a visitor message answers `404 not_found` without distinguishing them; a bot whose `feedbackEnabled` setting is off answers the same `404 not_found` and stores nothing; a malformed body, `ref` or `value` is `400 invalid`; missing or bad token `401 unauthorized`, and so is a present `Origin` that the appearance does not authorize (same answer as a bad token, with CORS echoing the origin); a missing `Origin` is `403 origin_denied`; too many cheap requests `429 rate_limited` with `Retry-After` before the body is read; an unexpected failure `500 internal`. Neither the visitor's text nor the rating value is logged or emitted as an event.

## Server limits

The server limits are fixed and kept in memory, per IP address (an IPv6 address counts by its /64, with a second limit per /48): sessions, turns and cheap reads each have their own hourly limit (every request to these routes also spends one read, before its body is read), and a session accepts one turn at a time (a second one gets `429`, or `409 in_progress` if it has a `sendId`) and a limited number per ten minutes. A bot has no ceiling of its own, so many visitors at once never take each other's turn. Going over any of them is a `429` with `Retry-After`. The client IP is the TCP peer, or what `BUBBLECHAT_TRUSTED_PROXIES` and `BUBBLECHAT_CLIENT_IP_HEADER` make of the proxy's headers; if it cannot be told, the request fails with `500` instead of sharing one limit. With `BUBBLECHAT_CLIENT_IP_HEADER` the app must not be reachable except through that proxy: otherwise every request chooses its own IP and the limits mean nothing. Request bodies are limited to 16 KB.

## Widget rules

- **Requests.** Every call uses `credentials: "same-origin"` (the token travels in `Authorization`) and `referrerPolicy: "no-referrer"`, so the API never learns the URL of the page the visitor is on. From a site the API is another origin, so no cookie is ever sent; only on the instance's own panel, which is the same origin as the API, does the panel session go with the request (see [the instance's own origin](#the-instances-own-origin-probar)). Authorization relies on `Origin`, which the browser still sends, and no response allows credentials.
- **Browser storage.** Nothing is stored in the browser before the visitor opens the chat. By default the session goes in `sessionStorage` under `bubblechat:<appearanceId>:session` as `{ token, expiresAt, language? }`, so it lives only as long as the tab. `language` is there only when the visitor picked one with the language button: a detected language is never stored. No cookies. An expired `sessionStorage` entry is only cleaned when the visitor opens the chat; reading whether a session exists before that (to decide the proactive bubble) writes nothing. There is no timer at expiry: a `localStorage` entry that is expired or invalid stays physically in the browser until the widget next loads its config, which retires it (removing does not create an identifier); a valid remembered entry stays untouched until the chat opens.
- **Conversation persistence (optional per appearance).** Every session starts with 24 hours (`POST /session`), also when `config.conversationPersistence` is present. Then the chat shows an unchecked opt-in control (`Remember this conversation on this device`, in the widget's language) once a session exists and `localStorage` is usable; if it is blocked the control is not offered and no extension is requested. Only if the visitor ticks it does the widget call `POST /persistence` with `{ remember: true }` and the token of this conversation; only after the server answers with the new `expiresAt` (30 days from the conversation's start) does it write that token to `localStorage` under the same key, so another tab or a later visit resumes the conversation. Once the control acts, a pending decision does not move focus away or allow a second overlapping change (`aria-disabled`). Unticking removes this token's `localStorage` entry synchronously in the gesture itself, before the request, and keeps the conversation in this tab's `sessionStorage` with its previous expiry; it then calls `POST /persistence` with `{ remember: false }` and, when the server confirms a future shortened `expiresAt`, updates that entry to it. If the request fails, `localStorage` is still gone and the server keeps the extended lifetime until it expires; if the server confirms a past expiry, the widget keeps no stored entry and ends the session. Only the token, `expiresAt` and the picked language are stored, never messages or contact data. A `401` from `/persistence`, `/turn` or `/history`, a confirmed past expiry, «New conversation» or disabling persistence drop the opt-in; such a `401` or past expiry opens a fresh 24-hour unremembered session (when it ends a turn that was cut, only once the visitor presses «Retry»). A `401` from `/feedback` does not renew the session: it reverts that answer's vote and disables only that answer, like an unknown reference. On config load, an expired or invalid `localStorage` entry is removed, and so is any entry of an appearance without persistence. If that one was still valid, whichever tab left it, the widget also sends `{ remember: false }` with its token, so it does not keep its 30 days; this can happen before the chat opens, opens no session and stores nothing. A conversation in progress goes on; if the answer says its token has ended (`401` or a past expiry), the token is dropped and the next message opens a new session. If storage is blocked or full or the server does not confirm, the session stays in the other store or in memory and the control does not claim it is saved; if `localStorage` rejects the confirmed entry the widget asks the server to shorten the session back, and a `401` or a past expiry in that answer ends the session as when unticking. Repeating the request or ticking again rewrites the same fixed expiry and never extends it. Each tab's own `sessionStorage` entry wins over `localStorage` when deciding what that tab resumes, and new sessions always go to `sessionStorage`; the single `localStorage` key belongs to the last tab that remembered its conversation, so two tabs with different conversations do not mix tokens or expiries. Two open tabs are not synced live; a stale tab never resurrects an entry removed by another. The panel's Try view omits `conversationPersistence`, never shows the control and uses `sessionStorage` only.
- **Proactive bubble.** `/config` may ask the widget for a one-time bubble next to the launcher. It is shown only when `proactive.enabled` is true with a known `trigger`, an integer `delaySeconds` from 0 to 300 and a non-blank `texts.proactiveMessage`; missing, old-shaped or out-of-range values disable it. It also requires `status.state === "active"` from that initial config response (the status is a snapshot: the widget does not poll for a pause or cap reached later), no valid stored session (this tab's `sessionStorage` entry or, when persistence is enabled, a remembered `localStorage` entry), and a visitor who has not opened the chat or dismissed the bubble in this mounted widget. `after_delay` counts `delaySeconds` from when the config is painted and interaction does not reset it. `idle` counts from the visitor's last keyboard, pointer-press, scroll, wheel or touch interaction with the page or the widget; pointer movement alone does not reset it, and neither does the scroll of an element inside the page, which may move by itself (a carousel). A hidden tab pauses the countdown and shows nothing; returning to visible restarts the full delay. With 0 seconds the bubble appears asynchronously once the launcher is mounted, never before the launcher. The bubble is two sibling buttons—the message, which opens the chat like the launcher, and a dismiss icon with a localized `aria-label`—with the message announced in a polite status region always mounted in the widget root, never stealing focus; dismissing returns focus to the launcher. Showing or dismissing the bubble writes nothing to browser storage; opening the chat, from the bubble or the launcher, runs the normal session flow and stores the session token (and may clean an expired stored entry). After dismissing, opening the chat (even when `/session` fails) or unmounting it never returns in that mounted widget, and a new mount counts as a new page load.
- **Answer feedback.** When `config.feedbackEnabled` is `true`, each stored assistant answer that has a `ref` shows an accessible group of two buttons (thumbs up and thumbs down) under its text, after the stream ends (including a stored incomplete answer). They are not shown on the welcome text, on visitor messages or while the answer is streaming, and are hidden when the setting is off or the server is older. Pressing a button sends `{ ref, value }` to `POST /feedback`; pressing the already selected one sends `null` to remove it. While saving, the buttons keep the focus and expose `aria-disabled="true"`; a session expired or unknown reference announces that the answer can no longer be rated instead of asking to retry. The selected state is exposed with `aria-pressed`, is rebuilt from `history`, and is cleared with «New conversation»; nothing extra is stored in the browser or requested before the chat opens.
- **New conversation.** The header has a «New conversation» button (`aria-label` and `title`, in the widget's language) while the chat is active. It aborts a turn still in progress on the client (the server finishes and stores it as it would for any visitor that goes away), removes this conversation's token from both stores (another tab's remembered conversation stays) and opens a fresh session without resuming any stored one, turns the opt-in control back to unchecked, empties the visible conversation and calls `POST /session` as on the first open, so a `429` shows the same wait message as a start does. The previous conversation stays on the server; the visitor just stops seeing it. The focus goes to the message field and the live region says «Nueva conversación iniciada.» / «New conversation started.». It asks for no confirmation: nothing is deleted.
- **Typing.** What the visitor types in the message field does not reach the page's bubbling key listeners, so its one-key shortcuts do not fire; Escape, Tab and combinations with Ctrl, Meta or Alt do. A message half written survives closing and reopening the chat, only in memory, until it is sent or a new conversation starts.
- **AI notice.** `texts.aiNotice` is never empty: the visitor must always know they are talking to an AI.
- **Epilogue.** Every turn asks for the epilogue (`epilogue: true`). From the first U+001E on, the body is never shown, announced or kept in an incomplete answer: the visitor sees and hears only the text before it, also while it arrives and when the stream breaks. The widget reads the epilogue only after a clean end, ignores keys it does not know and an epilogue it cannot read, and turns `contact: "created"` into `bubblechat:contact-saved` (see [JavaScript API](#javascript-api)).
- **Markdown.** Answers support paragraphs, bold, italics, inline code, fenced code blocks, bulleted and numbered lists, `https:` links and GFM tables (a header row, a `|---|:-:|--:|` delimiter row with the same number of cells, up to 20 columns, optional outer pipes, `\|` for a literal pipe). Short body rows are padded and extra cells dropped. A table ends at the first line without a `|` (a blank line, a code fence or a list item also end it) and has at most 200 body rows; the lines after that go on as ordinary text. A table whose delimiter row has not arrived yet shows as text until it does. A table indented under a list item (`1. Option` followed by indented rows) stays inside that item, so the numbering goes on. A numbered item shows the number written before it, up to three digits, also when bullets, a paragraph or a code block split the list; an unbroken list with `1.` before every item counts up, and a longer number (`2026. `) is text. Code between three backticks on a single line is inline code. The table scrolls sideways inside the message; code and right-aligned columns do not wrap. Headings, quotes and nested lists are shown as text.
- **Images.** `![description](https://…)` loads as an image only when the URL's host is in `imageHosts`, exactly (no subdomains, no other port); from any other host it is a link named by its description, or by its host without one. The visitor's browser asks that server directly, with `referrerpolicy="no-referrer"` and `loading="lazy"`. The image sits in a box of fixed shape, light in both themes, so nothing moves when it loads, and the box shows the description while the answer is still arriving (the image is requested once, when it ends) and if the image fails. A site whose own Content Security Policy restricts `img-src` must allow those hosts too. An image inside a link is not supported, and a space or a parenthesis in the URL must be percent-encoded.
- **Links.** A URL written without link syntax (`https://…`) is a link too, without the punctuation after it; it reads as its whole host and the first 24 characters of the rest. While the answer arrives it is already a link, to what has arrived of it. Only `https:` links are rendered as links, in Markdown answers, welcome buttons of kind `link`, `privacyUrl`, `legalUrl` and `poweredBy.url`. Raw HTML in answers is shown as text, never parsed.
- **Language.** The widget sends `/config` `lang=<html lang>,<navigator.languages…>` (or `navigator.language` when the browser gives no list): trimmed, without empty ones or repeats (in any case), at most 8. It takes `language` from the answer and never chooses on its own, so its texts and the language of its turns always agree. Its own words (buttons, status lines, labels) exist in the six languages of the catalogue; an unknown one falls back to English.
- **Language button.** With two or more entries in `languages`, the header shows an icon-only globe button that lists them, each with its name in its own language. Choosing one asks `/config` for that language and switches the interface, with the `status` of that answer if the chat was showing that the bot is not active (or starting the chat if it is active by then); the following turns send the new `language`. The choice is stored with the session (`language` above) and goes first among the candidates after a reload, so it lasts as long as that conversation; «New conversation» forgets it and detects again. With a single language there is no button. Changing language mid-conversation changes the language the prompt names from that turn on (breaking the prompt cache once); the assistant still answers in the language of the visitor's last message.

## Development mock server

`widget/dev/server.ts` implements this contract in memory, with canned streaming answers, so the widget can be built and walked through in a browser without the app or a database.

```sh
pnpm build:widget   # builds public/widget.js
pnpm dev:widget     # starts the mock server; Ctrl+C stops it
```

| URL | What |
| --- | --- |
| `http://127.0.0.1:5181` | API (`/api/widget/*`) and `/widget.js`, served from `public/widget.js` with `Cache-Control: no-store`. Rebuild and reload to pick up changes. |
| `http://localhost:5180` | Host page on the allowed origin. |
| `http://localhost:5182` | The same host page on an origin that is not allowed: every API call gets `403 origin_denied`. |

Ports can be changed with `WIDGET_DEV_API_PORT`, `WIDGET_DEV_HOST_PORT` and `WIDGET_DEV_DENIED_PORT`; the allowed origin follows `WIDGET_DEV_HOST_PORT`.

The host page applies deliberately hostile CSS to check the Shadow DOM isolation and links to every useful variant. Its query parameters:

| Parameter | Values |
| --- | --- |
| `a` | Appearance id: `demo` (light, neutral accent, right; `es`, `en`; answer feedback on), `multi` (`en`, `es`, `fr`, `de`, default `en`: the language button with a default that is not the catalogue's first; feedback off), `solo` (only `it`: no language button), `coat` (auto theme, left; `es`, `en`, `pt`), `dark` (dark theme; `es`, `en`, `de`; answer feedback on), `paused`, `proactive` (proactive after a 2 s delay, right; `es`, `en`), `proactive-idle` (proactive after 2 s of inactivity, left and dark; `es`, `en`); any other id tests the unknown-appearance answer (`403 origin_denied`). |
| `lang` | `lang` attribute of the page. Empty means no attribute, to test the browser's languages (`navigator.languages`). |
| `browser` | Replaces the browser's languages (`navigator.languages`, and `navigator.language` with the first) with a comma-separated list, such as `?browser=fr-FR,en`; without it the browser's own are used. |
| `host` | `light` or `dark` background of the page itself. |
| `twice` | `1` includes the script twice; the widget must mount once. |

Its «JavaScript API» box has a button for each method (`send` sends a fixed question), one that calls `open()` five seconds after the click, when the activation has expired, so the widget must refuse it and warn in the console (unless there was another click or key press on the page in between, which gives a new activation), and a log of what each call returned and of every event that reached `window`, from a listener added before the script.

Each mock appearance offers the languages listed above, the first being its default, and the mock server fits `lang` as `/config` does. Turn texts that trigger specific behavior:

| Text | Result |
| --- | --- |
| `/429` | `429 rate_limited` with `Retry-After: 30`. |
| `/409` | `409 not_active` with a `paused` status. |
| `/500` | `500 internal`, on every attempt; the question is stored. |
| `/401` | `401 unauthorized`; the session is dropped, as if it had expired. |
| `/fail` | Starts streaming and drops the connection halfway. Its second attempt («Retry») answers whole. |
| `/late` | Drops the connection before the first word and has the whole answer ready 5 seconds later: until then a repetition gets `in_progress`. |
| `/xss` | Streams Markdown with injection attempts (raw HTML, `javascript:` and `data:` links, an `http:` link, and a table whose header and cells hold raw HTML and a `javascript:` link) next to legitimate formatting. |
| `/contact` | A short answer that, when the turn asks for the epilogue, ends with `{"contact":"created"}` sent in two pieces: the first time in the conversation only, as a real lead. |
| `/epilogue` | The sample answer, ending with an epilogue whose only key the widget does not know (`{"unknown":"ignored"}`): no event, nothing shown. |
| `/image` | A picture that loads, one that does not exist, one of a host that is not allowed (a link) and one in a table. The pictures come from `picsum.photos`, so it needs the internet. |
| anything else | A Markdown answer in the turn's language that echoes the question, with bold, italics, a list, an https link, inline code and a table with code references and right-aligned numbers (to try the narrow-widget scroll). |

Sessions last 24 hours and disappear when the server stops; the opt-in persistence call extends them to 30 days from their start or shortens them back to 24 hours.