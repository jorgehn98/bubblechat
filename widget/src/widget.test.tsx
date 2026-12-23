import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { HistoryMessage, PublicConfig, PublicStatus } from "./api/types";
import { HOST_TAG, start, UNMOUNT_EVENT } from "./boot";
import type { PageControls } from "./page-api";

const API = "https://bc.example";
const SESSION_KEY = "bubblechat:app_1:session";

type Route = (init: RequestInit) => Response | Promise<Response>;
type Call = { method: string; path: string; url: URL; init: RequestInit };

let routes: Record<string, Route | Route[]>;
let calls: Call[];

function makeConfig(overrides: Partial<PublicConfig> = {}, texts: Partial<PublicConfig["texts"]> = {}): PublicConfig {
  return {
    appearanceId: "app_1",
    language: "es",
    languages: ["es", "en"],
    theme: "light",
    style: { accent: "#0a7d4f", radius: "lg", position: "right" },
    brand: { name: "Acme Cycles" },
    texts: {
      launcherLabel: "Abrir el chat de Acme Cycles",
      title: "Asistente de Acme Cycles",
      subtitle: "acme.example",
      aiNotice: "Hablas con un asistente de IA de Acme Cycles.",
      privacyFirstLayer: "Acme Cycles trata tus mensajes para responderte.",
      privacyUrl: "https://acme.example/privacidad",
      legalUrl: "https://acme.example/aviso-legal",
      welcome: "Hola, ¿en qué te ayudo?",
      inputPlaceholder: "Escribe tu pregunta",
      proactiveMessage: "Hola, ¿necesitas ayuda?",
      buttons: [],
      ...texts,
    },
    imageHosts: [],
    feedbackEnabled: false,
    poweredBy: { show: true },
    proactive: { enabled: false, trigger: "after_delay", delaySeconds: 10 },
    status: { state: "active" },
    ...overrides,
  };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

const session = (token = "tok_1") => json({ token, expiresAt: "2099-01-01T00:00:00Z", status: { state: "active" } });

/** A reply stream the test feeds chunk by chunk. */
function controlledStream(ref?: string) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const state = { cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (controller = c),
    cancel: () => void (state.cancelled = true),
  });
  const encoder = new TextEncoder();
  return {
    state,
    response: () =>
      new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8", ...(ref === undefined ? {} : { "X-BubbleChat-Message-Ref": ref }) },
      }),
    push: (text: string) => controller.enqueue(encoder.encode(text)),
    end: () => controller.close(),
    fail: () => controller.error(new Error("connection lost")),
  };
}

/** A moment of the clock of the test: what the server stores for a turn sent now. */
const stamp = (secondsAgo = 0) => new Date(Date.now() - secondsAgo * 1000).toISOString();

const textReply = (text: string) => () => new Response(text, { status: 200 });

async function fakeFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input));
  const method = init.method ?? "GET";
  const path = url.pathname.replace("/api/widget/", "");
  calls.push({ method, path, url, init });
  const route = routes[`${method} ${path}`];
  const handler = Array.isArray(route) ? route.shift() : route;
  if (!handler) throw new TypeError(`Unexpected request ${method} ${path}`);
  return handler(init);
}

const callsTo = (key: string) => calls.filter((call) => `${call.method} ${call.path}` === key);
const bodyOf = (call: Call | undefined) => JSON.parse(String(call?.init.body)) as Record<string, unknown>;
const authOf = (call: Call | undefined) => new Headers(call?.init.headers).get("Authorization");

const hosts = () => document.querySelectorAll(HOST_TAG);
const shadow = () => {
  const root = document.querySelector(HOST_TAG)?.shadowRoot;
  if (!root) throw new Error("widget host not mounted");
  return root;
};
const launcher = () => shadow().querySelector<HTMLButtonElement>(".launcher");
const dialog = () => shadow().querySelector("dialog");
const field = () => shadow().querySelector<HTMLInputElement>("#bc-input");
const log = () => shadow().querySelector("[role=log]");
const liveRegion = () => shadow().querySelector("output");
const announced = () => liveRegion()?.textContent ?? "";
/** What the panel shows, leaving out what only the live region says. */
const text = () =>
  [...(dialog()?.children ?? [])]
    .filter((child) => child !== liveRegion())
    .map((child) => child.textContent)
    .join("");

type Viewport = { width?: number; height?: number };
const setViewport = (viewport: Viewport) =>
  (window as unknown as { happyDOM: { setViewport: (viewport: Viewport) => void } }).happyDOM.setViewport(viewport);

/** Everything written to the live region from now on, emptyings included. */
function recordAnnouncements(): string[] {
  const region = liveRegion();
  if (!region) throw new Error("no live region");
  const heard: string[] = [];
  new MutationObserver(() => heard.push(region.textContent ?? "")).observe(region, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  return heard;
}

/**
 * Every key written to or removed from sessionStorage from now on. A spy on Storage.prototype misses them:
 * happy-dom hands out its storage methods already bound, once read.
 */
function recordStorageWrites(): string[] {
  const real = sessionStorage;
  const writes: string[] = [];
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => real.getItem(key),
    setItem: (key: string, value: string) => {
      writes.push(key);
      real.setItem(key, value);
    },
    removeItem: (key: string) => {
      writes.push(key);
      real.removeItem(key);
    },
    clear: () => real.clear(),
    key: (index: number) => real.key(index),
    get length() {
      return real.length;
    },
  });
  return writes;
}

const focused = () => shadow().activeElement;
const pressEscape = (target: Element | null | undefined) =>
  target?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
/** Clicks as a keyboard user does: with the focus on the control. */
function activate(button: HTMLButtonElement | null | undefined) {
  button?.focus();
  expect(focused()).toBe(button);
  button?.click();
}
const sendButton = () => shadow().querySelector<HTMLButtonElement>("button[type=submit]");
const buttonNamed = (name: string) =>
  [...shadow().querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === name);
const feedbackButtons = () => [...shadow().querySelectorAll<HTMLButtonElement>(".w-feedback button")];
const feedbackGroup = () => shadow().querySelector<HTMLElement>(".w-feedback-group");
const replyWith = (answer: string, ref: string) => () =>
  new Response(answer, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "X-BubbleChat-Message-Ref": ref } });
/** A reference as the server makes them: 32 base64url characters. */
const TURN_REF = "t".repeat(32);
const asked = (question: string, secondsAgo = 0): HistoryMessage => ({ role: "user", text: question, at: stamp(secondsAgo), complete: true });
const answered = (answer: string, secondsAgo = 0, ref?: string): HistoryMessage => ({
  role: "assistant",
  text: answer,
  at: stamp(secondsAgo),
  complete: true,
  ...(ref === undefined ? {} : { ref }),
});
const activeHistory = (messages: HistoryMessage[]) => json({ messages, status: { state: "active" } });
/** Leaves a conversation in the tab, as a reload finds it. */
const resumable = (extra: Record<string, unknown> = {}) =>
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: "tok_old", expiresAt: "2099-01-01T00:00:00Z", ...extra }));
const ownMessages = () => [...shadow().querySelectorAll(".msg-me")].map((message) => message.textContent);

async function mountWidget() {
  start(document);
  await vi.waitFor(() => expect(launcher()).not.toBeNull());
}

async function openWidget() {
  await mountWidget();
  launcher()?.click();
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
}

async function waitForField() {
  await vi.waitFor(() => expect(field()?.readOnly).toBe(false));
}

async function sendMessage(message: string) {
  await waitForField();
  const input = field();
  if (!input) throw new Error("no field");
  input.value = message;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => expect(sendButton()?.disabled).toBe(false));
  activate(sendButton());
}

beforeEach(() => {
  calls = [];
  routes = {
    "GET config": () => json(makeConfig()),
    "POST session": () => session(),
    // What a turn that broke finds stored: nothing, unless the test says otherwise.
    "GET history": () => json({ messages: [], status: { state: "active" } }),
  };
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  document.documentElement.lang = "es";
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US", "en"]);
  sessionStorage.clear();
  localStorage.clear();
  const script = document.createElement("script");
  script.src = `${API}/widget.js`;
  script.dataset.appearance = "app_1";
  document.head.append(script);
});

afterEach(() => {
  for (const host of hosts()) {
    if (host.shadowRoot) render(null, host.shadowRoot);
    host.remove();
  }
  document.head.querySelectorAll("script").forEach((script) => script.remove());
  Reflect.deleteProperty(navigator, "userActivation");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setViewport({ width: 1024, height: 768 });
});

describe("loading on the host page", () => {
  it("paints the launcher from the public config and stores nothing until the visitor opens it", async () => {
    const writes = recordStorageWrites();

    await mountWidget();

    expect(calls.map((call) => `${call.method} ${call.url.href}`)).toEqual([
      "GET https://bc.example/api/widget/config?a=app_1&lang=es%2Cen-US%2Cen",
    ]);
    expect(launcher()?.getAttribute("aria-label")).toBe("Abrir el chat de Acme Cycles");
    expect(launcher()?.getAttribute("aria-expanded")).toBe("false");
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);
    expect(document.cookie).toBe("");
    expect(writes).toEqual([]);

    launcher()?.click();

    await vi.waitFor(() => expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull());
    expect(bodyOf(callsTo("POST session")[0])).toEqual({ appearanceId: "app_1", language: "es" });
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "")).toEqual({
      token: "tok_1",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    expect(launcher()?.getAttribute("aria-expanded")).toBe("true");
  });

  it("gives its shadow style the nonce the script was loaded with, so a page with a nonce-based CSP applies it", async () => {
    const script = document.head.querySelector("script");
    if (!script) throw new Error("no embed script");
    script.nonce = "n0nce-of-the-page";

    await mountWidget();

    // happy-dom has no nonce property, so Preact writes the attribute; a browser sets the property, which CSP reads.
    const style = shadow().querySelector("style");
    expect(style?.nonce || style?.getAttribute("nonce")).toBe("n0nce-of-the-page");
  });

  it("puts no nonce on its style on a page that gave none", async () => {
    await mountWidget();

    expect(shadow().querySelector("style")?.hasAttribute("nonce")).toBe(false);
  });

  it("mounts a single widget when the script runs twice", async () => {
    start(document);
    start(document);
    await mountWidget();

    expect(hosts()).toHaveLength(1);
    expect(callsTo("GET config")).toHaveLength(1);
  });

  it("paints nothing and warns once when the config is refused", async () => {
    routes["GET config"] = () => json({ error: { code: "origin_denied" } }, 403);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    start(document);

    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(shadow().childNodes).toHaveLength(0);
  });
});

/** The matchMedia listeners alive at each moment. */
function trackMediaListeners(): Set<unknown> {
  const listening = new Set<unknown>();
  const real = window.matchMedia.bind(window);
  vi.stubGlobal("matchMedia", (query: string) =>
    Object.assign(real(query), {
      addEventListener: (_type: string, listener: unknown) => void listening.add(listener),
      removeEventListener: (_type: string, listener: unknown) => void listening.delete(listener),
    }),
  );
  return listening;
}

describe("taken away by the page", () => {
  it("unmounts its whole tree, media listeners included, when the page fires the unmount event on the host", async () => {
    routes["GET config"] = () => json(makeConfig({ theme: "auto" }));
    const listening = trackMediaListeners();
    await openWidget();
    expect(listening.size).toBeGreaterThan(0);

    const host = document.querySelector(HOST_TAG);
    host?.dispatchEvent(new Event(UNMOUNT_EVENT));

    expect(host?.shadowRoot?.childNodes).toHaveLength(0);
    // Preact runs the effects' cleanups after the unmount, not during it.
    await vi.waitFor(() => expect(listening.size).toBe(0));
  });

  it("aborts the turn in progress and asks the server nothing more", async () => {
    const stream = controlledStream(TURN_REF);
    routes["POST turn"] = () => stream.response();
    await openWidget();
    await sendMessage("Hola");
    await vi.waitFor(() => expect(callsTo("POST turn")).toHaveLength(1));

    document.querySelector(HOST_TAG)?.dispatchEvent(new Event(UNMOUNT_EVENT));

    await vi.waitFor(() => expect(callsTo("POST turn")[0]?.init.signal?.aborted).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(callsTo("GET history")).toHaveLength(0);
  });

  it("mounts nothing when the host was removed while the config loaded", async () => {
    let answer: ((response: Response) => void) | undefined;
    routes["GET config"] = () => new Promise<Response>((resolve) => (answer = resolve));
    const listening = trackMediaListeners();
    start(document);
    await vi.waitFor(() => expect(callsTo("GET config")).toHaveLength(1));
    const host = document.querySelector(HOST_TAG);
    host?.remove();

    answer?.(json(makeConfig({ theme: "auto" })));
    // The fake answer settles in microtasks; one macrotask later the mount has run to its end.
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(host?.shadowRoot?.childNodes).toHaveLength(0);
    expect(listening.size).toBe(0);
  });
});

const frenchConfig = (languages = ["es", "en", "fr"]) =>
  makeConfig(
    { language: "fr", languages },
    {
      launcherLabel: "Ouvrir le chat d’Acme Cycles",
      title: "Assistant d’Acme Cycles",
      aiNotice: "Vous discutez avec l’assistant IA d’Acme Cycles.",
      privacyFirstLayer: "Acme Cycles traite vos messages pour vous répondre.",
      welcome: "Bonjour, comment puis-je vous aider ?",
      inputPlaceholder: "Écrivez votre question",
    },
  );

const spanishConfig = () => json(makeConfig({ languages: ["es", "en", "fr"] }));
const widgetRoot = () => shadow().querySelector(".bc-widget");

describe("language", () => {
  it("offers the page language and then the browser's, and speaks the one the server chose", async () => {
    document.documentElement.lang = "ja";
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["fr-FR", "en"]);
    routes["GET config"] = () => json(frenchConfig());

    await openWidget();

    expect(callsTo("GET config")[0]?.url.searchParams.get("lang")).toBe("ja,fr-FR,en");
    await vi.waitFor(() => expect(callsTo("POST session")).toHaveLength(1));
    expect(bodyOf(callsTo("POST session")[0])).toEqual({ appearanceId: "app_1", language: "fr" });
    expect(widgetRoot()?.getAttribute("lang")).toBe("fr");
    expect(launcher()?.getAttribute("aria-label")).toBe("Fermer le chat");
    expect(shadow().getElementById("bc-ai")?.textContent).toBe("IA Vous discutez avec l’assistant IA d’Acme Cycles.");
  });

  it("does not choose again on its own: the server's language wins over the page's", async () => {
    document.documentElement.lang = "es-MX";
    routes["GET config"] = () => json(makeConfig({ language: "en", languages: ["en", "es"] }));
    routes["POST turn"] = textReply("Yes.");

    await openWidget();
    await sendMessage("Hola");

    expect(bodyOf(callsTo("POST session")[0])).toMatchObject({ language: "en" });
    expect(bodyOf(callsTo("POST turn")[0])).toMatchObject({ language: "en" });
    expect(launcher()?.getAttribute("aria-label")).toBe("Close the chat");
  });

  it("falls back to the browser's single language when it gives no list", async () => {
    document.documentElement.lang = "";
    vi.spyOn(navigator, "languages", "get").mockReturnValue([]);
    vi.spyOn(navigator, "language", "get").mockReturnValue("de-DE");

    await mountWidget();

    expect(callsTo("GET config")[0]?.url.searchParams.get("lang")).toBe("de-DE");
  });

  it.each([
    ["fr", "Fermer le chat", "Nouvelle conversation"],
    ["pt", "Fechar o chat", "Nova conversa"],
    ["de", "Chat schließen", "Neue Unterhaltung"],
    ["it", "Chiudi la chat", "Nuova conversazione"],
  ])("has its own texts in %s", async (language, close, restart) => {
    routes["GET config"] = () => json(makeConfig({ language, languages: [language] }));

    await openWidget();
    await waitForField();

    expect(launcher()?.getAttribute("aria-label")).toBe(close);
    expect(newButton()?.getAttribute("aria-label")).toBe(restart);
  });
});

const globe = () => shadow().querySelector<HTMLButtonElement>(".w-lang-button");
const menu = () => shadow().querySelector("[role=menu]");
const menuItems = () => [...shadow().querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")];
const press = (key: string) =>
  focused()?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

/** A response the test lets through when it wants: a request that comes back late. */
function deferred() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((settle) => (resolve = settle));
  return { route: () => promise, resolve };
}

const englishConfig = () => json(makeConfig({ language: "en", languages: ["es", "en", "fr"] }));
const storedEntry = () => JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}") as Record<string, unknown>;
const LANGUAGE_ERRORS = /cambiar el idioma|langue n’a pas pu|language could not/;

async function pickLanguage(name: string) {
  activate(globe());
  await vi.waitFor(() => expect(menu()).not.toBeNull());
  activate(menuItems().find((item) => item.textContent === name));
}

describe("language picker", () => {
  it("is not there when the bot speaks a single language", async () => {
    routes["GET config"] = () => json(makeConfig({ languages: ["es"] }));

    await openWidget();
    await waitForField();

    expect(globe()).toBeNull();
  });

  it("lists the bot's languages, each in its own language, and works from the keyboard", async () => {
    routes["GET config"] = () => json(makeConfig({ languages: ["es", "en", "fr"] }));
    await openWidget();
    await waitForField();

    expect(globe()?.getAttribute("aria-label")).toBe("Cambiar idioma");
    expect(globe()?.getAttribute("aria-haspopup")).toBe("menu");
    expect(globe()?.getAttribute("aria-expanded")).toBe("false");
    activate(globe());

    await vi.waitFor(() => expect(menu()).not.toBeNull());
    expect(globe()?.getAttribute("aria-expanded")).toBe("true");
    expect(globe()?.getAttribute("aria-controls")).toBe(menu()?.id);
    expect(menuItems().map((item) => [item.textContent, item.lang, item.getAttribute("aria-checked")])).toEqual([
      ["Español", "es", "true"],
      ["English", "en", "false"],
      ["Français", "fr", "false"],
    ]);
    expect(focused()).toBe(menuItems()[0]);
    press("ArrowDown");
    expect(focused()?.textContent).toBe("English");
    press("ArrowUp");
    press("ArrowUp");
    expect(focused()?.textContent).toBe("Français");
    press("Home");
    expect(focused()?.textContent).toBe("Español");
    press("End");
    expect(focused()?.textContent).toBe("Français");

    press("Escape");

    await vi.waitFor(() => expect(menu()).toBeNull());
    expect(focused()).toBe(globe());
    expect(globe()?.getAttribute("aria-expanded")).toBe("false");
    expect(dialog()).not.toBeNull();
    expect(callsTo("GET config")).toHaveLength(1);
  });

  it("closes on a click outside it", async () => {
    routes["GET config"] = () => json(makeConfig({ languages: ["es", "en"] }));
    await openWidget();
    activate(globe());
    await vi.waitFor(() => expect(menu()).not.toBeNull());

    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));

    await vi.waitFor(() => expect(menu()).toBeNull());
  });

  it("changes the texts and the next turns, keeps the history, and saves the choice with the conversation", async () => {
    routes["GET config"] = [spanishConfig, () => json(frenchConfig())];
    routes["POST turn"] = [textReply("Claro."), textReply("Bien sûr.")];
    await openWidget();
    await sendMessage("Hola");
    await vi.waitFor(() => expect(text()).toContain("Claro."));

    await pickLanguage("Français");

    await vi.waitFor(() => expect(widgetRoot()?.getAttribute("lang")).toBe("fr"));
    expect(callsTo("GET config")[1]?.url.searchParams.get("lang")).toBe("fr");
    expect(focused()).toBe(globe());
    expect(globe()?.getAttribute("aria-label")).toBe("Changer de langue");
    expect(field()?.placeholder).toBe("Écrivez votre question");
    expect(text()).toContain("Hola");
    expect(text()).toContain("Claro.");
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}")).toEqual({
      token: "tok_1",
      expiresAt: "2099-01-01T00:00:00Z",
      language: "fr",
    });

    await sendMessage("Bonjour");

    await vi.waitFor(() => expect(text()).toContain("Bien sûr."));
    expect(bodyOf(callsTo("POST turn")[1])).toEqual({ text: "Bonjour", language: "fr", epilogue: true });
    expect(callsTo("POST session")).toHaveLength(1);
  });

  it("keeps the language when the change fails, and says so", async () => {
    routes["GET config"] = [() => json(makeConfig()), () => json({ error: { code: "internal" } }, 500)];
    await openWidget();
    await waitForField();

    await pickLanguage("English");

    const failure = "No se ha podido cambiar el idioma. Inténtalo de nuevo.";
    await vi.waitFor(() => expect(text()).toContain(failure));
    await vi.waitFor(() => expect(announced()).toBe(failure));
    expect(widgetRoot()?.getAttribute("lang")).toBe("es");
    expect(buttonNamed("Reintentar")).toBeUndefined();
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").language).toBeUndefined();
  });

  it("asks first for the language picked in the tab's conversation after a reload", async () => {
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ token: "tok_old", expiresAt: "2099-01-01T00:00:00Z", language: "fr" }),
    );
    routes["GET config"] = () => json(frenchConfig());
    routes["POST turn"] = textReply("Bien sûr.");

    await openWidget();
    await sendMessage("Bonjour");

    expect(callsTo("GET config")[0]?.url.searchParams.get("lang")).toBe("fr,es,en-US,en");
    expect(launcher()?.getAttribute("aria-label")).toBe("Fermer le chat");
    expect(callsTo("POST session")).toHaveLength(0);
    expect(bodyOf(callsTo("POST turn")[0])).toMatchObject({ language: "fr" });
  });

  it("writes nothing on a reload before the chat opens, and a new conversation forgets the language picked before it", async () => {
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ token: "tok_old", expiresAt: "2099-01-01T00:00:00Z", language: "fr" }),
    );
    const writes = recordStorageWrites();
    routes["GET config"] = [() => json(frenchConfig()), spanishConfig];
    routes["POST session"] = () => session("tok_2");

    await mountWidget();

    expect(widgetRoot()?.getAttribute("lang")).toBe("fr");
    expect(writes).toEqual([]);
    launcher()?.click();
    await waitForField();
    expect(writes).toEqual([]);

    activate(newButton());

    await vi.waitFor(() => expect(storedEntry().token).toBe("tok_2"));
    expect(callsTo("GET config")[1]?.url.searchParams.get("lang")).toBe("es,en-US,en");
    expect(bodyOf(callsTo("POST session")[0])).toEqual({ appearanceId: "app_1", language: "es" });
    expect(storedEntry().language).toBeUndefined();
    expect(widgetRoot()?.getAttribute("lang")).toBe("es");
  });

  it("lets detection win over a stored language the bot no longer offers, and does not take it as picked", async () => {
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ token: "tok_old", expiresAt: "2099-01-01T00:00:00Z", language: "it" }),
    );
    routes["GET config"] = spanishConfig;
    routes["POST session"] = () => session("tok_2");

    await openWidget();
    await waitForField();

    expect(callsTo("GET config")[0]?.url.searchParams.get("lang")).toBe("it,es,en-US,en");
    expect(widgetRoot()?.getAttribute("lang")).toBe("es");
    activate(newButton());
    await vi.waitFor(() => expect(storedEntry().token).toBe("tok_2"));
    // Nothing picked: the new conversation keeps the language it has, without asking for the config again.
    expect(callsTo("GET config")).toHaveLength(1);
    expect(bodyOf(callsTo("POST session")[0])).toMatchObject({ language: "es" });
  });

  it.each([
    ["answers", englishConfig],
    ["fails", () => json({ error: { code: "internal" } }, 500)],
  ])("ends in the last language picked when the change before it %s late, with no false error", async (_, lateAnswer) => {
    const late = deferred();
    routes["GET config"] = [spanishConfig, late.route, () => json(frenchConfig())];
    await openWidget();
    await waitForField();

    await pickLanguage("English");
    await vi.waitFor(() => expect(callsTo("GET config")).toHaveLength(2));
    await pickLanguage("Français");
    await vi.waitFor(() => expect(widgetRoot()?.getAttribute("lang")).toBe("fr"));
    late.resolve(lateAnswer());
    // The late answer settles in microtasks; a macrotask later its handling has run to its end.
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(widgetRoot()?.getAttribute("lang")).toBe("fr");
    expect(text()).not.toMatch(LANGUAGE_ERRORS);
    expect(announced()).not.toMatch(LANGUAGE_ERRORS);
    expect(storedEntry().language).toBe("fr");
  });

  it("opens the new conversation in a language picked while it was starting", async () => {
    const late = deferred();
    routes["GET config"] = [spanishConfig, () => json(frenchConfig()), late.route, englishConfig];
    routes["POST session"] = [() => session("tok_1"), () => session("tok_2")];
    await openWidget();
    await waitForField();
    await pickLanguage("Français");
    await vi.waitFor(() => expect(widgetRoot()?.getAttribute("lang")).toBe("fr"));

    activate(newButton());
    await vi.waitFor(() => expect(callsTo("GET config")).toHaveLength(3));
    await pickLanguage("English");
    await vi.waitFor(() => expect(widgetRoot()?.getAttribute("lang")).toBe("en"));
    const heard = recordAnnouncements();
    late.resolve(spanishConfig());

    await vi.waitFor(() => expect(storedEntry().token).toBe("tok_2"));
    expect(bodyOf(callsTo("POST session")[1])).toEqual({ appearanceId: "app_1", language: "en" });
    expect(storedEntry().language).toBe("en");
    expect(widgetRoot()?.getAttribute("lang")).toBe("en");
    await vi.waitFor(() => expect(heard).toContain("New conversation started."));
  });

  it("goes back to the detected language with a new conversation", async () => {
    routes["GET config"] = [spanishConfig, () => json(frenchConfig()), spanishConfig];
    routes["POST session"] = [() => session("tok_1"), () => session("tok_2")];
    await openWidget();
    await waitForField();
    await pickLanguage("Français");
    await vi.waitFor(() => expect(widgetRoot()?.getAttribute("lang")).toBe("fr"));
    const heard = recordAnnouncements();

    activate(newButton());

    await vi.waitFor(() => expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_2"));
    expect(callsTo("GET config")[2]?.url.searchParams.get("lang")).toBe("es,en-US,en");
    expect(bodyOf(callsTo("POST session")[1])).toEqual({ appearanceId: "app_1", language: "es" });
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").language).toBeUndefined();
    expect(widgetRoot()?.getAttribute("lang")).toBe("es");
    await vi.waitFor(() => expect(heard).toContain("Nueva conversación iniciada."));
  });
});

/** A key as a browser sends it: it leaves the shadow root. */
function typeKey(target: Element | null, key: string, init: KeyboardEventInit = {}) {
  for (const type of ["keydown", "keyup"]) {
    target?.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, composed: true, cancelable: true, ...init }));
  }
}

describe("opening the chat", () => {
  it("shows the AI notice in the dialog description and the first privacy layer", async () => {
    await openWidget();

    const panel = dialog();
    const description = shadow().getElementById(panel?.getAttribute("aria-describedby") ?? "");
    expect(shadow().getElementById(panel?.getAttribute("aria-labelledby") ?? "")?.textContent).toBe(
      "Asistente de Acme Cycles",
    );
    expect(description?.textContent).toBe("IA Hablas con un asistente de IA de Acme Cycles.");
    expect(text()).toContain("Acme Cycles trata tus mensajes para responderte.");
    const links = [...shadow().querySelectorAll("a")].map((link) => link.getAttribute("href"));
    expect(links).toEqual(["https://acme.example/privacidad", "https://acme.example/aviso-legal"]);
  });

  it("keeps a default AI notice if the configured one is empty", async () => {
    routes["GET config"] = () => json(makeConfig({}, { aiNotice: "  " }));

    await openWidget();

    expect(shadow().getElementById("bc-ai")?.textContent).toBe("IA Estás hablando con un asistente de IA.");
  });

  it("shows the status message without a field when the bot is paused", async () => {
    routes["POST session"] = () =>
      json({ token: null, expiresAt: null, status: { state: "paused", message: "Volvemos el lunes." } });

    await openWidget();

    await vi.waitFor(() => expect(text()).toContain("Volvemos el lunes."));
    expect(field()).toBeNull();
    expect(shadow().getElementById("bc-ai")).not.toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it("shows the status when creating the session answers 409", async () => {
    routes["POST session"] = () =>
      json({ error: { code: "not_active" }, status: { state: "unavailable", message: "Chat cerrado." } }, 409);

    await openWidget();

    await vi.waitFor(() => expect(text()).toContain("Chat cerrado."));
    expect(field()).toBeNull();
  });

  it("ignores a status inside an error that is not a 409", async () => {
    routes["POST session"] = () =>
      json({ error: { code: "internal" }, status: { state: "paused", message: "No debe verse." } }, 500);

    await openWidget();

    await vi.waitFor(() => expect(text()).toContain("No se ha podido iniciar el chat."));
    expect(text()).not.toContain("No debe verse.");
  });

  it("keeps the focus in the panel when the field goes away, so Escape still closes", async () => {
    routes["POST session"] = () => json({ token: null, expiresAt: null, status: { state: "paused" } });

    await openWidget();

    await vi.waitFor(() => expect(text()).toContain("Este chat está en pausa."));
    await vi.waitFor(() => expect(shadow().activeElement).toBe(dialog()));
    shadow().activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(shadow().activeElement).toBe(launcher());
  });

  it("resumes the tab's conversation from its history", async () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: "tok_old", expiresAt: "2099-01-01T00:00:00Z" }));
    routes["GET history"] = () =>
      json({
        messages: [
          { role: "user", text: "¿Tenéis cascos?", at: "2026-12-08T10:00:00Z", complete: true },
          { role: "assistant", text: "Sí, de 24 V.", at: "2026-12-08T10:00:02Z", complete: true },
        ],
        status: { state: "active" },
      });

    await openWidget();

    await vi.waitFor(() => expect(text()).toContain("Sí, de 24 V."));
    expect(text()).toContain("¿Tenéis cascos?");
    expect(text()).not.toContain("Respuesta incompleta");
    expect(authOf(callsTo("GET history")[0])).toBe("Bearer tok_old");
    expect(callsTo("POST session")).toHaveLength(0);
  });

  it("marks an incomplete answer on reload, and shows no empty bubble for one of only spaces", async () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: "tok_old", expiresAt: "2099-01-01T00:00:00Z" }));
    routes["GET history"] = () =>
      json({
        messages: [
          { role: "user", text: "Cuéntame más", at: "2026-12-08T10:00:00Z", complete: true },
          { role: "assistant", text: "El casco urbano sirve", at: "2026-12-08T10:00:02Z", complete: false },
          { role: "user", text: "¿Y la otra?", at: "2026-12-08T10:01:00Z", complete: true },
          { role: "assistant", text: "  \n", at: "2026-12-08T10:01:02Z", complete: false },
        ],
        status: { state: "active" },
      });

    await openWidget();

    await vi.waitFor(() => expect(text()).toContain("El casco urbano sirve"));
    const bubbles = [...(log()?.querySelectorAll(".msg-bot") ?? [])];
    expect(bubbles.map((bubble) => bubble.textContent)).toEqual([
      "Asistente: El casco urbano sirveRespuesta incompleta",
      "Asistente: Respuesta incompleta",
    ]);
    expect(log()?.querySelectorAll(".w-md")).toHaveLength(1);
  });

  it("starts a new conversation when the stored token is rejected", async () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: "tok_old", expiresAt: "2099-01-01T00:00:00Z" }));
    routes["GET history"] = () => json({ error: { code: "unauthorized" } }, 401);
    routes["POST session"] = () => session("tok_new");

    await openWidget();

    await vi.waitFor(() => expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_new"));
  });

  it("leaves the focus on the host page when the visitor moves there while the chat loads", async () => {
    let answer!: (response: Response) => void;
    routes["POST session"] = () => new Promise((resolve) => (answer = resolve));
    await openWidget();
    await vi.waitFor(() => expect(focused()).toBe(field()));

    // A click on the page outside the widget, on nothing focusable.
    field()?.blur();
    await vi.waitFor(() => expect(callsTo("POST session")).toHaveLength(1));
    answer(session());
    await waitForField();
    // Longer than Preact takes to run the effects of the new phase.
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(focused()).toBeNull();
  });

  it("says why the chat did not start in the language picked afterwards", async () => {
    routes["GET config"] = [spanishConfig, englishConfig];
    routes["POST session"] = () => json({}, 500);
    await openWidget();
    await vi.waitFor(() => expect(text()).toContain("No se ha podido iniciar el chat. Inténtalo de nuevo."));

    await pickLanguage("English");

    await vi.waitFor(() => expect(text()).toContain("The chat could not start. Please try again."));
    expect(text()).not.toContain("No se ha podido iniciar");
  });

  it("paints no bubble for an empty welcome", async () => {
    routes["GET config"] = () => json(makeConfig({}, { welcome: "" }));

    await openWidget();
    await waitForField();

    expect(shadow().querySelector(".msg-bot")).toBeNull();
  });

  it("keeps a message half written when the chat is closed, and empties it with a new conversation", async () => {
    await openWidget();
    await waitForField();
    const input = field();
    if (!input) throw new Error("no field");
    input.value = "Mi pedido es";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    pressEscape(input);
    await vi.waitFor(() => expect(dialog()).toBeNull());
    launcher()?.click();
    await vi.waitFor(() => expect(field()?.value).toBe("Mi pedido es"));

    activate(newButton());
    await vi.waitFor(() => expect(field()?.value).toBe(""));
  });

  it("keeps the keys typed in the field from the page's shortcuts, but not Escape, Tab or key combinations", async () => {
    await openWidget();
    await waitForField();
    const heard: string[] = [];
    const listen = (event: KeyboardEvent) => void heard.push(`${event.type} ${event.key}`);
    for (const type of ["keydown", "keyup"] as const) document.addEventListener(type, listen);
    onTestFinished(() => {
      for (const type of ["keydown", "keyup"] as const) document.removeEventListener(type, listen);
    });

    typeKey(field(), "/");
    typeKey(field(), "ArrowLeft");
    expect(heard).toEqual([]);

    typeKey(field(), "Tab");
    typeKey(field(), "k", { ctrlKey: true });
    typeKey(sendButton(), "/");
    expect(heard).toEqual(["keydown Tab", "keyup Tab", "keydown k", "keyup k", "keydown /", "keyup /"]);
  });

  it("closes on Escape and gives the focus back to the launcher", async () => {
    await openWidget();
    await vi.waitFor(() => expect(shadow().activeElement).toBe(field()));

    field()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(shadow().activeElement).toBe(launcher());
    expect(launcher()?.getAttribute("aria-expanded")).toBe("false");
  });
});

const noSession = (status: PublicStatus) => json({ token: null, expiresAt: null, status });
async function reopen() {
  shadow().querySelector<HTMLButtonElement>(".w-x")?.click();
  await vi.waitFor(() => expect(dialog()).toBeNull());
  launcher()?.click();
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
}

describe("a bot that is not active", () => {
  const paused = { state: "paused", message: "En pausa, vuelve luego." } as const;
  const pausedEn = { state: "paused", message: "Paused, come back later." } as const;

  it("says so in the language the visitor picks, and announces it", async () => {
    routes["GET config"] = [() => json(makeConfig({ status: paused })), () => json(makeConfig({ language: "en", status: pausedEn }))];
    routes["POST session"] = () => noSession(paused);
    await openWidget();
    await vi.waitFor(() => expect(text()).toContain(paused.message));

    await pickLanguage("English");

    await vi.waitFor(() => expect(shadow().getElementById("bc-status")?.textContent).toBe(pausedEn.message));
    await vi.waitFor(() => expect(announced()).toBe(pausedEn.message));
  });

  it("starts the chat in the picked language when the bot is active again by then", async () => {
    routes["GET config"] = [() => json(makeConfig({ status: paused })), () => json(makeConfig({ language: "en" }))];
    routes["POST session"] = [() => noSession(paused), () => session()];
    await openWidget();
    await vi.waitFor(() => expect(text()).toContain(paused.message));

    await pickLanguage("English");

    await waitForField();
    expect(callsTo("POST session").map((call) => bodyOf(call).language)).toEqual(["es", "en"]);
    expect(text()).not.toContain(paused.message);
  });

  it("asks for the status of a resumed conversation in the interface's language", async () => {
    resumable({ language: "en" });
    routes["GET config"] = () => json(makeConfig({ language: "en", status: pausedEn }));
    routes["GET history"] = () => json({ messages: [], status: pausedEn });

    await openWidget();

    await vi.waitFor(() => expect(text()).toContain(pausedEn.message));
    expect(callsTo("GET history")[0]?.url.searchParams.get("lang")).toBe("en");
  });

  it("asks again each time the chat is reopened, and starts once the bot is active", async () => {
    routes["POST session"] = [() => noSession(paused), () => noSession(paused), () => session()];
    await openWidget();
    await vi.waitFor(() => expect(text()).toContain(paused.message));

    await reopen();
    await vi.waitFor(() => expect(callsTo("POST session")).toHaveLength(2));
    await vi.waitFor(() => expect(text()).toContain(paused.message));
    await reopen();

    await waitForField();
    expect(text()).not.toContain(paused.message);
    expect(callsTo("POST session")).toHaveLength(3);
  });

  it("brings the conversation back on reopening after it stopped halfway", async () => {
    routes["POST turn"] = [textReply("Claro."), () => json({ error: { code: "not_active" }, status: paused }, 409)];
    routes["GET history"] = () => activeHistory([asked("Hola"), answered("Claro.")]);
    await openWidget();
    await sendMessage("Hola");
    await vi.waitFor(() => expect(text()).toContain("Claro."));
    await sendMessage("¿Seguimos?");
    await vi.waitFor(() => expect(text()).toContain(paused.message));

    await reopen();

    await waitForField();
    expect(text()).toContain("Claro.");
    expect(callsTo("POST session")).toHaveLength(1);
  });

  it("shows nothing of a conversation that expired while the bot was away", async () => {
    routes["POST turn"] = [textReply("Claro."), () => json({ error: { code: "not_active" }, status: paused }, 409)];
    routes["GET history"] = () => json({ error: { code: "unauthorized" } }, 401);
    routes["POST session"] = [() => session("tok_1"), () => session("tok_2")];
    await openWidget();
    await sendMessage("Hola");
    await vi.waitFor(() => expect(text()).toContain("Claro."));
    await sendMessage("¿Seguimos?");
    await vi.waitFor(() => expect(text()).toContain(paused.message));

    await reopen();

    await waitForField();
    expect(storedEntry().token).toBe("tok_2");
    expect(text()).not.toContain("Claro.");
  });
});

describe("conversation", () => {
  it("streams the reply into one assistant message", async () => {
    const stream = controlledStream();
    routes["POST turn"] = () => stream.response();
    await openWidget();

    await sendMessage("  ¿Hacéis envíos?  ");

    await vi.waitFor(() => expect(text()).toContain("Escribiendo…"));
    expect(field()?.readOnly).toBe(true);
    const turn = callsTo("POST turn")[0];
    expect(bodyOf(turn)).toEqual({ text: "¿Hacéis envíos?", language: "es", epilogue: true });
    expect(authOf(turn)).toBe("Bearer tok_1");

    expect(log()?.getAttribute("aria-busy")).toBe("true");
    stream.push("Sí, a toda");
    await vi.waitFor(() => expect(log()?.lastElementChild?.textContent).toBe("Asistente: Sí, a toda"));
    expect(log()?.getAttribute("aria-busy")).toBe("true");
    stream.push(" España.");
    stream.end();

    await vi.waitFor(() => expect(log()?.hasAttribute("aria-busy")).toBe(false));
    expect(text()).toContain("Sí, a toda España.");
    expect(text()).not.toContain("Escribiendo…");
    await waitForField();
  });

  it("explains a rate limit with the seconds to wait", async () => {
    routes["POST turn"] = () => json({ error: { code: "rate_limited" } }, 429, { "Retry-After": "30" });
    await openWidget();

    await sendMessage("Hola");

    await vi.waitFor(() =>
      expect(text()).toContain("Has enviado demasiados mensajes. Vuelve a intentarlo en 30 s."),
    );
  });

  it("drops earlier failure notices when a new turn starts", async () => {
    routes["POST turn"] = [
      () => json({ error: { code: "rate_limited" } }, 429, { "Retry-After": "30" }),
      textReply("Ya puedes seguir."),
    ];
    await openWidget();
    await sendMessage("Hola");
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());

    await sendMessage("¿Seguimos?");

    await vi.waitFor(() => expect(text()).toContain("Ya puedes seguir."));
    expect(text()).not.toContain("demasiados mensajes");
    expect(buttonNamed("Reintentar")).toBeUndefined();
  });

  it("treats a reply stream that ends without text as a failure", async () => {
    const empty = controlledStream();
    routes["POST turn"] = [() => empty.response(), textReply("Ahora sí.")];
    await openWidget();

    await sendMessage("Hola");
    empty.end();

    await vi.waitFor(() => expect(text()).toContain("No se ha podido enviar el mensaje."));
    expect(log()?.querySelectorAll("div:empty")).toHaveLength(0);
    buttonNamed("Reintentar")?.click();
    await vi.waitFor(() => expect(text()).toContain("Ahora sí."));
  });

  it("keeps waiting for a reply that goes quiet for a long time, as a model that reasons does", async () => {
    const stream = controlledStream();
    routes["POST turn"] = () => stream.response();
    await openWidget();
    await waitForField();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    await sendMessage("Cuéntame más");
    stream.push("El casco urbano sirve");
    await vi.waitFor(() => expect(text()).toContain("El casco urbano sirve"));
    await vi.advanceTimersByTimeAsync(10 * 60_000);

    expect(text()).not.toContain("Respuesta incompleta");
    expect(buttonNamed("Reintentar")).toBeUndefined();
    expect(stream.state.cancelled).toBe(false);
    stream.push(" para la ciudad.");
    stream.end();
    await vi.waitFor(() => expect(text()).toContain("El casco urbano sirve para la ciudad."));
    expect(text()).not.toContain("Respuesta incompleta");
  });

  it("switches to the status view when the bot stops mid-conversation", async () => {
    routes["POST turn"] = () =>
      json({ error: { code: "not_active" }, status: { state: "limit_reached", message: "Hemos llegado al límite." } }, 409);
    await openWidget();

    await sendMessage("Hola");

    await vi.waitFor(() => expect(text()).toContain("Hemos llegado al límite."));
    expect(field()).toBeNull();
  });

  it("offers to retry a failed turn and resends the same text", async () => {
    routes["POST turn"] = [() => json({ error: { code: "internal" } }, 500), textReply("Ahora sí.")];
    await openWidget();

    await sendMessage("¿Precio?");
    await vi.waitFor(() => expect(text()).toContain("No se ha podido enviar el mensaje."));
    buttonNamed("Reintentar")?.click();

    await vi.waitFor(() => expect(text()).toContain("Ahora sí."));
    expect(text()).not.toContain("No se ha podido enviar el mensaje.");
    expect(callsTo("POST turn").map((call) => bodyOf(call).text)).toEqual(["¿Precio?", "¿Precio?"]);
    expect(text().split("¿Precio?")).toHaveLength(2);
  });

  it("shows the answer the server stored after a cut, and does not offer to pay for it again", async () => {
    const stream = controlledStream();
    routes["POST turn"] = () => stream.response();
    routes["GET history"] = () =>
      json({
        messages: [
          { role: "user", text: "Cuéntame más", at: stamp(), complete: true },
          { role: "assistant", text: "El casco urbano sirve para la ciudad", at: stamp(), complete: false },
        ],
        status: { state: "active" },
      });
    await openWidget();

    await sendMessage("Cuéntame más");
    stream.push("El casco urbano");
    await vi.waitFor(() => expect(text()).toContain("El casco urbano"));
    stream.fail();

    await vi.waitFor(() => expect(text()).toContain("El casco urbano sirve para la ciudad"));
    expect(text()).toContain("Respuesta incompleta");
    expect(text()).not.toContain("No se ha podido");
    expect(buttonNamed("Reintentar")).toBeUndefined();
    expect(callsTo("POST turn")).toHaveLength(1);
    expect(authOf(callsTo("GET history")[0])).toBe("Bearer tok_1");
    await waitForField();
  });

  it("shows a whole answer the server stored although the connection broke", async () => {
    const stream = controlledStream();
    routes["POST turn"] = () => stream.response();
    routes["GET history"] = () =>
      json({
        messages: [
          { role: "user", text: "Hola", at: stamp(), complete: true },
          { role: "assistant", text: "Hola, ¿qué tal?", at: stamp(), complete: true },
        ],
        status: { state: "active" },
      });
    await openWidget();

    await sendMessage("Hola");
    stream.fail();

    await vi.waitFor(() => expect(text()).toContain("Hola, ¿qué tal?"));
    expect(text()).not.toContain("Respuesta incompleta");
    expect(buttonNamed("Reintentar")).toBeUndefined();
    await vi.waitFor(() => expect(announced()).toBe("Hola, ¿qué tal?"));
  });

  it("does not take the answer to an earlier, identical message for the answer to this one, not even one without a reference", async () => {
    resumable();
    routes["POST turn"] = () => json({ error: { code: "internal" } }, 500);
    const stored = [asked("Hola", 2), answered("Hola, ¿qué tal?", 1)];
    routes["GET history"] = () => activeHistory(stored);
    await openWidget();
    await vi.waitFor(() => expect(text()).toContain("Hola, ¿qué tal?"));

    await sendMessage("Hola");

    await vi.waitFor(() => expect(text()).toContain("No se ha podido enviar el mensaje."));
    expect(text().split("Hola, ¿qué tal?")).toHaveLength(2);
    expect(buttonNamed("Reintentar")).toBeDefined();
  });

  it("shows the stored answer when it was too long for the history to return the question with it", async () => {
    const stream = controlledStream();
    routes["POST turn"] = () => stream.response();
    routes["GET history"] = () =>
      json({ messages: [{ role: "assistant", text: "Una respuesta muy larga", at: stamp(), complete: true }], status: { state: "active" } });
    await openWidget();

    await sendMessage("Cuéntamelo todo");
    stream.fail();

    await vi.waitFor(() => expect(text()).toContain("Una respuesta muy larga"));
    expect(text()).not.toContain("No se ha podido");
    expect(buttonNamed("Reintentar")).toBeUndefined();
  });

  it("says the reply is missing, not that the message was lost, when only the message was stored", async () => {
    routes["POST turn"] = [() => json({ error: { code: "internal" } }, 500), textReply("Ahora sí.")];
    routes["GET history"] = () =>
      json({ messages: [{ role: "user", text: "¿Precio?", at: stamp(), complete: true }], status: { state: "active" } });
    await openWidget();

    await sendMessage("¿Precio?");

    await vi.waitFor(() => expect(text()).toContain("No se ha podido obtener la respuesta."));
    expect(text()).not.toContain("No se ha podido enviar");
    buttonNamed("Reintentar")?.click();
    await vi.waitFor(() => expect(text()).toContain("Ahora sí."));
  });

  it("does not claim the message was not sent when the history cannot be read", async () => {
    routes["POST turn"] = () => json({ error: { code: "internal" } }, 500);
    routes["GET history"] = () => json({ error: { code: "internal" } }, 500);
    await openWidget();

    await sendMessage("¿Precio?");

    await vi.waitFor(() => expect(text()).toContain("No se ha podido obtener la respuesta."));
    expect(buttonNamed("Reintentar")).toBeDefined();
  });

  it("keeps a reply cut mid-stream, marked incomplete, with a retry", async () => {
    const stream = controlledStream();
    routes["POST turn"] = () => stream.response();
    await openWidget();

    await sendMessage("Cuéntame más");
    stream.push("El casco urbano sirve");
    await vi.waitFor(() => expect(text()).toContain("El casco urbano sirve"));
    stream.fail();

    await vi.waitFor(() => expect(text()).toContain("Respuesta incompleta"));
    expect(text()).toContain("El casco urbano sirve");
    expect(buttonNamed("Reintentar")).toBeDefined();
  });

  it("renews an expired session once and repeats the turn", async () => {
    routes["POST session"] = [() => session("tok_1"), () => session("tok_2")];
    routes["POST turn"] = [() => json({ error: { code: "unauthorized" } }, 401), textReply("Hecho.")];
    await openWidget();

    await sendMessage("Hola");

    await vi.waitFor(() => expect(text()).toContain("Hecho."));
    expect(callsTo("POST turn").map(authOf)).toEqual(["Bearer tok_1", "Bearer tok_2"]);
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_2");
  });

  it("shows the stored answer by its reference, whatever the visitor's clock says", async () => {
    const stream = controlledStream(TURN_REF);
    routes["POST turn"] = () => stream.response();
    // The visitor's clock runs two minutes ahead: everything the server stores looks older than the turn.
    routes["GET history"] = () => activeHistory([asked("Cuéntame más", 120), answered("Una respuesta entera", 119, TURN_REF)]);
    await openWidget();

    await sendMessage("Cuéntame más");
    stream.push("Una");
    stream.fail();

    await vi.waitFor(() => expect(text()).toContain("Una respuesta entera"));
    expect(text()).not.toContain("No se ha podido");
    expect(buttonNamed("Reintentar")).toBeUndefined();
  });

  it("does not say the message was lost when the server had taken it, whatever the visitor's clock says", async () => {
    const stream = controlledStream(TURN_REF);
    routes["POST turn"] = () => stream.response();
    routes["GET history"] = () => activeHistory([asked("Cuéntame más", 120)]);
    await openWidget();

    await sendMessage("Cuéntame más");
    stream.push("Una");
    stream.fail();

    await vi.waitFor(() => expect(text()).toContain("No se ha podido obtener la respuesta."));
    expect(text()).not.toContain("No enviado");
  });

  it.each([
    ["an identical message", "Sí", (first: HistoryMessage[]) => first],
    // The history leaves the question out when the answer alone is over its size limit.
    ["another message, with only that answer in the history", "¿Y guantes?", (first: HistoryMessage[]) => first.slice(-1)],
  ])("does not show an answer already on screen as the one to %s sent right after", async (_, next, stored) => {
    routes["POST turn"] = [replyWith("¿Quieres también el casco?", TURN_REF), () => json({ error: { code: "internal" } }, 500)];
    routes["GET history"] = () => activeHistory(stored([asked("Sí"), answered("¿Quieres también el casco?", 0, TURN_REF)]));
    await openWidget();
    await sendMessage("Sí");
    await vi.waitFor(() => expect(text()).toContain("¿Quieres también el casco?"));

    await sendMessage(next);

    await vi.waitFor(() => expect(text()).toContain("No se ha podido enviar el mensaje."));
    expect(text().split("¿Quieres también el casco?")).toHaveLength(2);
    expect(buttonNamed("Reintentar")).toBeDefined();
  });

  it("keeps a message that was not sent marked after the next one, and takes the mark off when a retry delivers it", async () => {
    routes["POST turn"] = [
      () => json({ error: { code: "rate_limited" } }, 429, { "Retry-After": "5" }),
      textReply("Dime."),
      () => json({ error: { code: "internal" } }, 500),
      textReply("Anotado."),
    ];
    await openWidget();
    await sendMessage("Mi pedido es el 4711");
    await vi.waitFor(() => expect(ownMessages()).toEqual(["Tú: Mi pedido es el 4711No enviado"]));

    await sendMessage("¿Hola?");
    await vi.waitFor(() => expect(text()).toContain("Dime."));
    expect(ownMessages()).toEqual(["Tú: Mi pedido es el 4711No enviado", "Tú: ¿Hola?"]);

    await sendMessage("Es el 4711");
    await vi.waitFor(() => expect(ownMessages().at(-1)).toBe("Tú: Es el 4711No enviado"));
    buttonNamed("Reintentar")?.click();
    await vi.waitFor(() => expect(text()).toContain("Anotado."));
    expect(ownMessages()).toEqual(["Tú: Mi pedido es el 4711No enviado", "Tú: ¿Hola?", "Tú: Es el 4711"]);
  });

  it("treats a reply of only spaces that breaks as no reply at all", async () => {
    const stream = controlledStream();
    routes["POST turn"] = () => stream.response();
    await openWidget();

    await sendMessage("Hola");
    stream.push(" \n");
    stream.fail();

    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());
    expect(text()).not.toContain("Respuesta incompleta");
  });

  it("offers to retry a question the resumed conversation holds without an answer", async () => {
    resumable();
    routes["GET history"] = () => activeHistory([asked("¿Precio?", 600)]);
    routes["POST turn"] = textReply("Son 20 €.");
    await openWidget();
    await vi.waitFor(() => expect(text()).toContain("No se ha podido obtener la respuesta."));
    expect(text()).not.toContain("No enviado");

    buttonNamed("Reintentar")?.click();

    await vi.waitFor(() => expect(text()).toContain("Son 20 €."));
    expect(callsTo("POST turn").map((call) => bodyOf(call).text)).toEqual(["¿Precio?"]);
    expect(ownMessages()).toEqual(["Tú: ¿Precio?"]);
    expect(text()).not.toContain("No se ha podido");
  });

  it("shows the answer stored meanwhile instead of asking the same question again", async () => {
    resumable();
    routes["GET history"] = [
      () => activeHistory([asked("¿Precio?", 600)]),
      () => activeHistory([asked("¿Precio?", 600), answered("Son 20 €.", 1, TURN_REF)]),
    ];
    await openWidget();
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());

    buttonNamed("Reintentar")?.click();

    await vi.waitFor(() => expect(text()).toContain("Son 20 €."));
    await vi.waitFor(() => expect(announced()).toBe("Son 20 €."));
    expect(callsTo("POST turn")).toHaveLength(0);
    expect(ownMessages()).toEqual(["Tú: ¿Precio?"]);
    expect(buttonNamed("Reintentar")).toBeUndefined();
    await waitForField();
  });

  const cutAnswer = { ...answered("El casco urbano", 0, TURN_REF), complete: false };

  /** Asks, and loses the connection with part of the answer on screen, before the server stores that part. */
  async function askAndLoseTheConnection() {
    const stream = controlledStream(TURN_REF);
    routes["POST turn"] = [() => stream.response()];
    routes["GET history"] = [() => activeHistory([asked("Cuéntame más")])];
    await openWidget();
    await sendMessage("Cuéntame más");
    stream.push("El casco urbano");
    await vi.waitFor(() => expect(text()).toContain("El casco urbano"));
    stream.fail();
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());
  }

  it("asks again when the answer stored meanwhile is a cut one", async () => {
    await askAndLoseTheConnection();
    routes["POST turn"] = replyWith("El casco urbano sirve para la ciudad.", "u".repeat(32));
    routes["GET history"] = () => activeHistory([asked("Cuéntame más"), cutAnswer]);

    buttonNamed("Reintentar")?.click();

    await vi.waitFor(() => expect(text()).toContain("El casco urbano sirve para la ciudad."));
    expect(callsTo("POST turn")).toHaveLength(2);
    expect(buttonNamed("Reintentar")).toBeUndefined();
  });

  it("keeps the retry when it fails and only the cut answer is stored", async () => {
    await askAndLoseTheConnection();
    routes["POST turn"] = () => json({ error: { code: "internal" } }, 500);
    routes["GET history"] = () => activeHistory([asked("Cuéntame más"), cutAnswer]);

    buttonNamed("Reintentar")?.click();

    await vi.waitFor(() => expect(callsTo("GET history")).toHaveLength(3));
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());
    expect(text()).toContain("No se ha podido obtener la respuesta.");
    expect(ownMessages()).toEqual(["Tú: Cuéntame más"]);
  });

  it("puts the whole answer stored meanwhile in the place of the cut one", async () => {
    await askAndLoseTheConnection();
    routes["GET history"] = () => activeHistory([asked("Cuéntame más"), answered("El casco urbano sirve para la ciudad.", 0, TURN_REF)]);

    buttonNamed("Reintentar")?.click();

    await vi.waitFor(() => expect(text()).toContain("El casco urbano sirve para la ciudad."));
    expect(callsTo("POST turn")).toHaveLength(1);
    expect(text()).not.toContain("Respuesta incompleta");
    expect(text().split("El casco urbano")).toHaveLength(2);
  });

  it.each([
    ["ahead", 120],
    ["behind", -120],
  ])("finds the message stored by a turn that failed before its first text with the visitor's clock %s", async (_, secondsAgo) => {
    routes["POST turn"] = () => json({ error: { code: "internal" } }, 500);
    routes["GET history"] = () => activeHistory([asked("¿Precio?", secondsAgo)]);
    await openWidget();

    await sendMessage("¿Precio?");

    await vi.waitFor(() => expect(text()).toContain("No se ha podido obtener la respuesta."));
    expect(ownMessages()).toEqual(["Tú: ¿Precio?"]);
  });

  it("does not call a message unsent when it is refused because its first request is still being answered", async () => {
    routes["POST turn"] = () => json({ error: { code: "rate_limited" } }, 429, { "Retry-After": "5" });
    routes["GET history"] = [
      () => activeHistory([asked("¿Precio?")]),
      () => activeHistory([asked("¿Precio?"), answered("Son 20 €.", 0, TURN_REF)]),
    ];
    await openWidget();

    await sendMessage("¿Precio?");
    await vi.waitFor(() => expect(text()).toContain("Vuelve a intentarlo en 5 s."));
    expect(ownMessages()).toEqual(["Tú: ¿Precio?"]);
    buttonNamed("Reintentar")?.click();

    await vi.waitFor(() => expect(text()).toContain("Son 20 €."));
    expect(callsTo("POST turn")).toHaveLength(1);
  });

  it("does not call a refused message unsent when the history cannot be read", async () => {
    routes["POST turn"] = () => json({ error: { code: "rate_limited" } }, 429, { "Retry-After": "5" });
    routes["GET history"] = () => json({ error: { code: "rate_limited" } }, 429);
    await openWidget();

    await sendMessage("¿Precio?");

    await vi.waitFor(() => expect(text()).toContain("Vuelve a intentarlo en 5 s."));
    expect(ownMessages()).toEqual(["Tú: ¿Precio?"]);
  });

  it("does not call the second of two identical messages unsent when the history holds one and either may be it", async () => {
    routes["POST turn"] = () => json({ error: { code: "internal" } }, 500);
    routes["GET history"] = [() => json({ error: { code: "internal" } }, 500), () => activeHistory([asked("Sí")])];
    await openWidget();
    await sendMessage("Sí");
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());

    await sendMessage("Sí");

    await vi.waitFor(() => expect(callsTo("GET history")).toHaveLength(2));
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());
    expect(ownMessages()).toEqual(["Tú: Sí", "Tú: Sí"]);
  });

  it("calls a message unsent when the history holds only an earlier, identical one that was never answered", async () => {
    const stored = [asked("Sí", 9)];
    routes["POST turn"] = () => json({ error: { code: "internal" } }, 500);
    routes["GET history"] = () => activeHistory(stored);
    await openWidget();
    await sendMessage("Sí");
    await vi.waitFor(() => expect(text()).toContain("No se ha podido obtener la respuesta."));

    await sendMessage("Sí");

    await vi.waitFor(() => expect(ownMessages()).toEqual(["Tú: Sí", "Tú: SíNo enviado"]));
  });

  it("does not take what the retries of an earlier message left stored for a new, identical one", async () => {
    const first = asked("Sí", 9);
    const second = asked("Sí", 8);
    // The answer to the retry reaches the history late, after the widget looked.
    const late = { ...answered("¿Quieres", 7, TURN_REF), complete: false };
    routes["POST turn"] = [
      () => json({ error: { code: "internal" } }, 500),
      () => json({ error: { code: "internal" } }, 500),
      () => json({ error: { code: "rate_limited" } }, 429, { "Retry-After": "5" }),
    ];
    routes["GET history"] = [
      () => activeHistory([first]),
      () => activeHistory([first]),
      () => activeHistory([first, second]),
      () => activeHistory([first, second, late]),
    ];
    await openWidget();
    await sendMessage("Sí");
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());
    buttonNamed("Reintentar")?.click();
    await vi.waitFor(() => expect(callsTo("GET history")).toHaveLength(3));
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());

    await sendMessage("Sí");

    await vi.waitFor(() => expect(ownMessages()).toEqual(["Tú: Sí", "Tú: SíNo enviado"]));
    expect(text()).not.toContain("¿Quieres");
    expect(buttonNamed("Reintentar")).toBeDefined();
  });

  it("finds the answer a broken turn named, even with an earlier identical message in doubt", async () => {
    const stream = controlledStream(TURN_REF);
    const question = asked("Sí", 9);
    routes["POST turn"] = [() => json({ error: { code: "internal" } }, 500), () => stream.response()];
    routes["GET history"] = [
      () => json({ error: { code: "internal" } }, 500),
      () => activeHistory([question]),
      () => activeHistory([question, answered("¿Quieres también el casco?", 8, TURN_REF)]),
    ];
    await openWidget();
    await sendMessage("Sí");
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());
    await sendMessage("Sí");
    stream.push("¿Quieres");
    stream.fail();
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());

    buttonNamed("Reintentar")?.click();

    await vi.waitFor(() => expect(text()).toContain("¿Quieres también el casco?"));
    expect(callsTo("POST turn")).toHaveLength(2);
  });

  it("finds the answer to a resumed question when it leaves an earlier, identical one out of the history", async () => {
    const [first, second] = [asked("¿Precio?", 9), asked("¿Precio?", 8)];
    resumable();
    routes["GET history"] = [() => activeHistory([first, second]), () => activeHistory([second, answered("Son 20 €.", 1, TURN_REF)])];
    await openWidget();
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());

    buttonNamed("Reintentar")?.click();

    await vi.waitFor(() => expect(text()).toContain("Son 20 €."));
    expect(callsTo("POST turn")).toHaveLength(0);
  });

  it("does not call a message unsent when the history no longer reaches what was known before it", async () => {
    resumable();
    routes["POST turn"] = () => json({ error: { code: "internal" } }, 500);
    routes["GET history"] = [
      () => activeHistory([asked("Hola", 9), answered("Dime.", 8, TURN_REF)]),
      () => activeHistory([answered("Una respuesta muy larga", 2, "u".repeat(32)), asked("Otra cosa", 1)]),
    ];
    await openWidget();
    await vi.waitFor(() => expect(text()).toContain("Dime."));

    await sendMessage("¿Precio?");

    await vi.waitFor(() => expect(text()).toContain("No se ha podido obtener la respuesta."));
    expect(ownMessages()).toEqual(["Tú: Hola", "Tú: ¿Precio?"]);
  });

  it("ignores what the history of a conversation the visitor left says when it arrives late", async () => {
    let answerLate: ((response: Response) => void) | undefined;
    routes["POST session"] = [() => session("tok_1"), () => session("tok_2")];
    routes["POST turn"] = [
      () => json({ error: { code: "internal" } }, 500),
      () => json({ error: { code: "internal" } }, 500),
      () => json({ error: { code: "rate_limited" } }, 429, { "Retry-After": "30" }),
    ];
    routes["GET history"] = [
      () => new Promise<Response>((resolve) => (answerLate = resolve)),
      () => json({ error: { code: "internal" } }, 500),
      () => activeHistory([asked("Sí", 9), answered("¿Quieres también el casco?", 8, TURN_REF)]),
    ];
    await openWidget();
    await sendMessage("Hola");
    await vi.waitFor(() => expect(answerLate).toBeDefined());
    activate(newButton());
    await vi.waitFor(() => expect(storedEntry().token).toBe("tok_2"));
    await sendMessage("Sí");
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());
    answerLate?.(activeHistory([asked("Hola", 60)]));
    await new Promise((resolve) => setTimeout(resolve, 20));

    await sendMessage("Sí");

    await vi.waitFor(() => expect(text()).toContain("Vuelve a intentarlo en 30 s."));
    expect(text()).not.toContain("¿Quieres también el casco?");
    expect(buttonNamed("Reintentar")).toBeDefined();
  });

  it("asks again when the only answer in the history is not the one the broken turn named", async () => {
    await askAndLoseTheConnection();
    routes["POST turn"] = replyWith("El casco urbano sirve para la ciudad.", "u".repeat(32));
    routes["GET history"] = () => activeHistory([answered("La respuesta a otra pestaña", 0, "v".repeat(32))]);

    buttonNamed("Reintentar")?.click();

    await vi.waitFor(() => expect(text()).toContain("El casco urbano sirve para la ciudad."));
    expect(callsTo("POST turn")).toHaveLength(2);
    expect(text()).not.toContain("La respuesta a otra pestaña");
  });

  it("leaves a message in doubt when a turn still running refuses it and the history does not have it yet", async () => {
    const question = asked("Sí", 9);
    routes["POST turn"] = [
      () => json({ error: { code: "rate_limited" } }, 429, { "Retry-After": "2" }),
      () => json({ error: { code: "rate_limited" } }, 429, { "Retry-After": "30" }),
    ];
    routes["GET history"] = [() => activeHistory([]), () => activeHistory([question, answered("¿Quieres también el casco?", 8, TURN_REF)])];
    await openWidget();
    await sendMessage("Sí");
    await vi.waitFor(() => expect(text()).toContain("Vuelve a intentarlo en 2 s."));
    expect(ownMessages()).toEqual(["Tú: Sí"]);

    await sendMessage("Sí");

    await vi.waitFor(() => expect(text()).toContain("Vuelve a intentarlo en 30 s."));
    expect(ownMessages()).toEqual(["Tú: Sí", "Tú: Sí"]);
    expect(text()).not.toContain("¿Quieres también el casco?");
  });

  it("does not count the messages of an expired conversation as held by the new one", async () => {
    routes["POST session"] = [() => session("tok_1"), () => session("tok_2")];
    routes["POST turn"] = [
      () => json({ error: { code: "internal" } }, 500),
      () => json({ error: { code: "unauthorized" } }, 401),
      () => json({ error: { code: "internal" } }, 500),
    ];
    routes["GET history"] = () => activeHistory([asked("Sí")]);
    await openWidget();
    await sendMessage("Sí");
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());

    await sendMessage("Sí");

    await vi.waitFor(() => expect(callsTo("GET history").map(authOf)).toEqual(["Bearer tok_1", "Bearer tok_2"]));
    await vi.waitFor(() => expect(text()).toContain("No se ha podido obtener la respuesta."));
    expect(ownMessages()).toEqual(["Tú: Sí", "Tú: Sí"]);
  });

  it("does not call a stored question unsent when its retry is refused", async () => {
    resumable();
    routes["GET history"] = () => activeHistory([asked("¿Precio?", 600)]);
    routes["POST turn"] = () => json({ error: { code: "rate_limited" } }, 429, { "Retry-After": "5" });
    await openWidget();
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());

    buttonNamed("Reintentar")?.click();

    await vi.waitFor(() => expect(text()).toContain("Vuelve a intentarlo en 5 s."));
    expect(ownMessages()).toEqual(["Tú: ¿Precio?"]);
  });
});

const newButton = () => shadow().querySelector<HTMLButtonElement>(".w-new");

describe("new conversation", () => {
  it("is not offered while the chat is not active", async () => {
    routes["POST session"] = () => json({ token: null, expiresAt: null, status: { state: "paused" } });
    await openWidget();
    await vi.waitFor(() => expect(text()).toContain("Este chat está en pausa."));
    expect(newButton()).toBeNull();
  });

  it.each([
    ["es", "Nueva conversación"],
    ["en", "New conversation"],
  ])("offers it in %s, operable from the keyboard", async (lang, name) => {
    routes["GET config"] = () => json(makeConfig({ language: lang }));
    await openWidget();
    await waitForField();

    expect(newButton()?.getAttribute("aria-label")).toBe(name);
    expect(newButton()?.title).toBe(name);
    expect(newButton()?.type).toBe("button");
  });

  it("drops the stored session, opens a new one, and leaves the field focused and the old messages gone", async () => {
    routes["POST session"] = [() => session("tok_1"), () => session("tok_2")];
    routes["POST turn"] = textReply("Hola.");
    await openWidget();
    await sendMessage("Primera pregunta");
    await vi.waitFor(() => expect(text()).toContain("Hola."));
    const heard = recordAnnouncements();

    activate(newButton());

    await vi.waitFor(() => expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_2"));
    await waitForField();
    expect(callsTo("POST session")).toHaveLength(2);
    expect(callsTo("GET config")).toHaveLength(1);
    expect(text()).not.toContain("Primera pregunta");
    expect(log()?.children).toHaveLength(0);
    expect(focused()).toBe(field());
    await vi.waitFor(() => expect(heard).toContain("Nueva conversación iniciada."));

    routes["POST turn"] = textReply("De nuevo.");
    await sendMessage("Otra");
    await vi.waitFor(() => expect(text()).toContain("De nuevo."));
    expect(callsTo("POST turn").map(authOf)).toEqual(["Bearer tok_1", "Bearer tok_2"]);
  });

  it("leaves a reply that hangs: the turn is aborted, and what it sends later does not show up", async () => {
    const stream = controlledStream();
    routes["POST session"] = [() => session("tok_1"), () => session("tok_2")];
    routes["POST turn"] = () => stream.response();
    await openWidget();
    await sendMessage("¿Hacéis envíos?");
    stream.push("Sí, a toda");
    await vi.waitFor(() => expect(text()).toContain("Sí, a toda"));

    activate(newButton());

    await vi.waitFor(() => expect(stream.state.cancelled).toBe(true));
    expect(callsTo("POST turn")[0]?.init.signal?.aborted).toBe(true);
    await waitForField();
    expect(text()).not.toContain("¿Hacéis envíos?");
    expect(text()).not.toContain("Sí, a toda");
    expect(text()).not.toContain("No se ha podido");
    expect(callsTo("GET history")).toHaveLength(0);
    expect(log()?.hasAttribute("aria-busy")).toBe(false);
    expect(sendButton()?.disabled).toBe(false);
  });

  it("does not open a second session when the turn it left is refused as expired afterwards", async () => {
    let refuse!: () => void;
    const refused = new Promise<void>((resolve) => (refuse = resolve));
    routes["POST session"] = [() => session("tok_1"), () => session("tok_2"), () => session("tok_3")];
    routes["POST turn"] = async () => {
      await refused;
      return json({ error: { code: "unauthorized" } }, 401);
    };
    await openWidget();
    await sendMessage("Hola");
    await vi.waitFor(() => expect(callsTo("POST turn")).toHaveLength(1));

    activate(newButton());
    await vi.waitFor(() => expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_2"));
    await vi.waitFor(() => expect(callsTo("POST turn")[0]?.init.signal?.aborted).toBe(true));
    refuse();
    // Once the refused turn's response has been read, it must still not have opened another session.
    await vi.waitFor(() => expect(callsTo("POST session")).toHaveLength(2));
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_2");
  });

  it("shows the wait of the session rate limit and lets the visitor retry after it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    routes["POST session"] = [
      () => session("tok_1"),
      () => json({ error: { code: "rate_limited" } }, 429, { "Retry-After": "30" }),
      () => session("tok_2"),
    ];
    await openWidget();
    await waitForField();

    activate(newButton());

    await vi.waitFor(() => expect(text()).toContain("Ahora mismo no se pueden abrir más chats. Vuelve a intentarlo en 30 s."));
    expect(buttonNamed("Reintentar")).toBeUndefined();
    expect(newButton()).toBeNull();
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());
    buttonNamed("Reintentar")?.click();

    await vi.waitFor(() => expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_2"));
  });
});

const rememberBox = () => shadow().querySelector<HTMLInputElement>("#bc-remember");
const localEntry = () => JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null") as Record<string, unknown> | null;
const sessionEntry = () => JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null") as Record<string, unknown> | null;
const enabledConfig = () => makeConfig({ conversationPersistence: { days: 30 } });
const persistenceReply = (expiresAt: string) => () => json({ expiresAt });
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

describe("conversation persistence", () => {
  it("offers no control and writes no localStorage when the appearance leaves persistence off", async () => {
    await openWidget();
    await waitForField();
    expect(rememberBox()).toBeNull();
    expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it("offers an unchecked opt-in only after the chat is ready, and stores nothing before opening", async () => {
    routes["GET config"] = () => json(enabledConfig());
    const localWrites: string[] = [];
    const realLocal = localStorage;
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => realLocal.getItem(key),
      setItem: (key: string, value: string) => {
        localWrites.push(key);
        realLocal.setItem(key, value);
      },
      removeItem: (key: string) => {
        localWrites.push(key);
        realLocal.removeItem(key);
      },
      clear: () => realLocal.clear(),
      key: (index: number) => realLocal.key(index),
      get length() {
        return realLocal.length;
      },
    });

    await mountWidget();
    expect(rememberBox()).toBeNull();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(localWrites).toEqual([]);

    launcher()?.click();
    await waitForField();
    const box = rememberBox();
    expect(box).not.toBeNull();
    expect(box?.checked).toBe(false);
    expect(box?.getAttribute("aria-describedby")).toBe("bc-remember-hint");
    expect(shadow().querySelector("#bc-remember-hint")?.textContent).toContain("30 días");
    expect(shadow().querySelector("label[for=bc-remember] #bc-remember-hint")).toBeNull();
    expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it("waits for the server to confirm before moving the session to localStorage, keeping the control focusable", async () => {
    routes["GET config"] = () => json(enabledConfig());
    const pending = deferred();
    routes["POST persistence"] = pending.route;
    await openWidget();
    await waitForField();
    const extended = inDays(30);

    rememberBox()?.focus();
    rememberBox()?.click();
    await vi.waitFor(() => expect(callsTo("POST persistence")).toHaveLength(1));
    expect(bodyOf(callsTo("POST persistence")[0])).toEqual({ remember: true });
    expect(authOf(callsTo("POST persistence")[0])).toBe("Bearer tok_1");
    expect(rememberBox()?.getAttribute("aria-disabled")).toBe("true");
    expect(rememberBox()?.disabled).toBe(false);
    expect(rememberBox()?.checked).toBe(false);
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull();

    // A second activation while the POST is pending changes nothing and keeps the focus.
    rememberBox()?.click();
    expect(callsTo("POST persistence")).toHaveLength(1);
    expect(rememberBox()?.checked).toBe(false);
    expect(focused()).toBe(rememberBox());

    pending.resolve(json({ expiresAt: extended }));
    await vi.waitFor(() => expect(localEntry()?.token).toBe("tok_1"));
    expect(localEntry()?.expiresAt).toBe(extended);
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(rememberBox()?.checked).toBe(true);
    expect(rememberBox()?.getAttribute("aria-disabled")).toBeNull();
  });

  it("moves the current session to localStorage when ticked, resumes it on another visit, and moves it back when unticked", async () => {
    routes["GET config"] = () => json(enabledConfig());
    const extended = inDays(30);
    const shortened = inDays(1);
    routes["POST persistence"] = [persistenceReply(extended), persistenceReply(shortened)];
    const heard = await openWidget().then(async () => {
      await waitForField();
      const announcements = recordAnnouncements();
      rememberBox()?.click();
      await vi.waitFor(() => expect(localEntry()?.token).toBe("tok_1"));
      expect(localEntry()?.expiresAt).toBe(extended);
      expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
      expect(bodyOf(callsTo("POST persistence")[0])).toEqual({ remember: true });
      expect(authOf(callsTo("POST persistence")[0])).toBe("Bearer tok_1");
      expect(rememberBox()?.checked).toBe(true);
      await vi.waitFor(() => expect(announcements).toContain("Esta conversación se recordará en este dispositivo."));
      return announcements;
    });
    expect(heard).toContain("Esta conversación se recordará en este dispositivo.");

    // A later visit (clean page) resumes the remembered conversation and shows the control ticked.
    for (const host of hosts()) {
      if (host.shadowRoot) render(null, host.shadowRoot);
      host.remove();
    }
    calls = [];
    routes["GET history"] = () =>
      json({
        messages: [{ role: "user", text: "Pregunta anterior", at: "2026-12-08T10:00:00Z", complete: true }],
        status: { state: "active" },
      });
    await openWidget();
    await vi.waitFor(() => expect(text()).toContain("Pregunta anterior"));
    expect(authOf(callsTo("GET history")[0])).toBe("Bearer tok_1");
    expect(callsTo("POST session")).toHaveLength(0);
    expect(rememberBox()?.checked).toBe(true);
    const announcements = recordAnnouncements();

    rememberBox()?.click();
    await vi.waitFor(() => expect(announcements).toContain("Esta conversación no se recordará en este dispositivo."));
    await vi.waitFor(() => expect(sessionEntry()?.expiresAt).toBe(shortened));
    expect(bodyOf(callsTo("POST persistence")[0])).toEqual({ remember: false });
    expect(authOf(callsTo("POST persistence")[0])).toBe("Bearer tok_1");
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(rememberBox()?.checked).toBe(false);
  });

  it("keeps the session unremembered when the server refuses or fails to extend it", async () => {
    routes["GET config"] = () => json(enabledConfig());
    routes["POST persistence"] = () => json({ error: { code: "forbidden" } }, 403);
    await openWidget();
    await waitForField();
    const announcements = recordAnnouncements();

    rememberBox()?.click();

    await vi.waitFor(() => expect(announcements).toContain("No se ha podido recordar esta conversación en este dispositivo."));
    expect(rememberBox()?.checked).toBe(false);
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(sessionEntry()?.token).toBe("tok_1");
  });

  it("removes localStorage in the untick gesture itself, before the server answers, and then applies the shortened expiry", async () => {
    routes["GET config"] = () => json(enabledConfig());
    const extended = inDays(30);
    const shortened = inDays(1);
    const pending = deferred();
    routes["POST persistence"] = [persistenceReply(extended), pending.route];
    await openWidget();
    await waitForField();
    rememberBox()?.click();
    await vi.waitFor(() => expect(localEntry()?.token).toBe("tok_1"));
    await vi.waitFor(() => expect(rememberBox()?.checked).toBe(true));

    rememberBox()?.click();
    await vi.waitFor(() => expect(callsTo("POST persistence")).toHaveLength(2));
    // Already retired from localStorage while the POST is still pending.
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(sessionEntry()?.token).toBe("tok_1");
    expect(rememberBox()?.checked).toBe(false);
    expect(rememberBox()?.getAttribute("aria-disabled")).toBe("true");

    const announcements = recordAnnouncements();
    pending.resolve(json({ expiresAt: shortened }));
    await vi.waitFor(() => expect(sessionEntry()?.expiresAt).toBe(shortened));
    await vi.waitFor(() => expect(announcements).toContain("Esta conversación no se recordará en este dispositivo."));
  });

  it("still retires localStorage when unticking cannot reach the server", async () => {
    routes["GET config"] = () => json(enabledConfig());
    routes["POST persistence"] = [persistenceReply(inDays(30)), () => json({ error: { code: "internal" } }, 500)];
    await openWidget();
    await waitForField();
    rememberBox()?.click();
    await vi.waitFor(() => expect(localEntry()?.token).toBe("tok_1"));
    await vi.waitFor(() => expect(rememberBox()?.checked).toBe(true));
    const announcements = recordAnnouncements();

    rememberBox()?.click();

    await vi.waitFor(() => expect(announcements).toContain("Esta conversación no se recordará en este dispositivo."));
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(sessionEntry()?.token).toBe("tok_1");
    expect(rememberBox()?.checked).toBe(false);
  });

  it.each([
    ["401", () => json({ error: { code: "unauthorized" } }, 401)],
    ["past expiry", persistenceReply("2000-01-01T00:00:00.000Z")],
  ] as const)("ends the session and opens a fresh 24-hour unremembered one when marking hits %s without touching another tab's entry", async (_, failure) => {
    routes["GET config"] = () => json(enabledConfig());
    routes["POST session"] = [() => session("tok_1"), () => session("tok_new")];
    routes["POST turn"] = textReply("Hola.");
    routes["POST persistence"] = failure;
    await openWidget();
    await waitForField();
    const other = { token: "tok_other", expiresAt: inDays(20), language: "de" };
    localStorage.setItem(SESSION_KEY, JSON.stringify(other));

    rememberBox()?.click();

    await vi.waitFor(() => expect(sessionEntry()?.token).toBe("tok_new"));
    expect(localEntry()).toEqual(other);
    expect(rememberBox()?.checked).toBe(false);
    expect(callsTo("POST session")).toHaveLength(2);
    expect(sessionStorage.getItem(SESSION_KEY)).not.toContain("tok_1");
    await sendMessage("Después");
    await vi.waitFor(() => expect(callsTo("POST turn")).toHaveLength(1));
    expect(authOf(callsTo("POST turn")[0])).toBe("Bearer tok_new");
  });

  it.each([
    ["401", () => json({ error: { code: "unauthorized" } }, 401)],
    ["past expiry", persistenceReply("2000-01-01T00:00:00.000Z")],
  ] as const)("ends the session and opens a fresh 24-hour unremembered one when unticking hits %s without touching another tab's entry", async (_, failure) => {
    routes["GET config"] = () => json(enabledConfig());
    routes["POST session"] = [() => session("tok_1"), () => session("tok_new")];
    routes["POST turn"] = textReply("Hola.");
    routes["POST persistence"] = [persistenceReply(inDays(30)), failure];
    await openWidget();
    await waitForField();
    rememberBox()?.click();
    await vi.waitFor(() => expect(localEntry()?.token).toBe("tok_1"));
    await vi.waitFor(() => expect(rememberBox()?.checked).toBe(true));
    const other = { token: "tok_other", expiresAt: inDays(20), language: "de" };
    localStorage.setItem(SESSION_KEY, JSON.stringify(other));

    rememberBox()?.click();

    await vi.waitFor(() => expect(sessionEntry()?.token).toBe("tok_new"));
    expect(localEntry()).toEqual(other);
    expect(rememberBox()?.checked).toBe(false);
    expect(callsTo("POST session")).toHaveLength(2);
    expect(sessionStorage.getItem(SESSION_KEY)).not.toContain("tok_1");
    await sendMessage("Después");
    await vi.waitFor(() => expect(callsTo("POST turn")).toHaveLength(1));
    expect(authOf(callsTo("POST turn")[0])).toBe("Bearer tok_new");
  });

  it("starts a new conversation in sessionStorage with the opt-in unchecked, even after remembering", async () => {
    routes["GET config"] = () => json(enabledConfig());
    routes["POST session"] = [() => session("tok_1"), () => session("tok_2")];
    routes["POST persistence"] = persistenceReply(inDays(30));
    await openWidget();
    await waitForField();
    rememberBox()?.click();
    await vi.waitFor(() => expect(localEntry()?.token).toBe("tok_1"));

    activate(newButton());

    await vi.waitFor(() => expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_2"));
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(rememberBox()?.checked).toBe(false);
    expect(callsTo("POST persistence")).toHaveLength(1);
  });

  it("clears a remembered expired or corrupt entry and starts a new session unremembered", async () => {
    routes["GET config"] = () => json(enabledConfig());
    routes["POST session"] = () => session("tok_new");
    localStorage.setItem(SESSION_KEY, JSON.stringify({ token: "tok_old", expiresAt: "2000-01-01T00:00:00Z" }));
    await openWidget();
    await waitForField();
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_new");
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(rememberBox()?.checked).toBe(false);

    localStorage.setItem(SESSION_KEY, "{broken");
    sessionStorage.clear();
    for (const host of hosts()) {
      if (host.shadowRoot) render(null, host.shadowRoot);
      host.remove();
    }
    await openWidget();
    await waitForField();
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_new");
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it("retires a stale localStorage entry when the appearance no longer offers persistence", async () => {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ token: "tok_old", expiresAt: "2099-01-01T00:00:00Z" }));
    routes["POST session"] = () => session("tok_new");
    await openWidget();
    await waitForField();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_new");
    expect(rememberBox()).toBeNull();
  });

  it("offers no control and requests no extension when localStorage is blocked", async () => {
    routes["GET config"] = () => json(enabledConfig());
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
      clear: () => {},
      key: () => null,
      get length() {
        return 0;
      },
    };
    vi.stubGlobal("localStorage", blocked);
    await openWidget();
    await waitForField();
    expect(rememberBox()).toBeNull();
    expect(callsTo("POST persistence")).toHaveLength(0);
    expect(sessionEntry()?.token).toBe("tok_1");
  });

  it("undoes the server extension and announces failure when localStorage rejects the confirmed entry", async () => {
    routes["GET config"] = () => json(enabledConfig());
    routes["POST persistence"] = persistenceReply(inDays(30));
    const realLocal = localStorage;
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => realLocal.getItem(key),
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: (key: string) => realLocal.removeItem(key),
      clear: () => realLocal.clear(),
      key: (index: number) => realLocal.key(index),
      get length() {
        return realLocal.length;
      },
    });
    await openWidget();
    await waitForField();
    const announcements = recordAnnouncements();
    rememberBox()?.click();
    await vi.waitFor(() => expect(announcements).toContain("No se ha podido recordar esta conversación en este dispositivo."));
    expect(callsTo("POST persistence").map((call) => bodyOf(call))).toEqual([{ remember: true }, { remember: false }]);
    expect(rememberBox()?.checked).toBe(false);
    expect(sessionEntry()?.token).toBe("tok_1");
  });

  it("does not overwrite another tab's remembered entry when a pending session opens, and remembers the hook's own token", async () => {
    routes["GET config"] = () => json(enabledConfig());
    const pendingSession = deferred();
    routes["POST session"] = pendingSession.route;
    await mountWidget();
    launcher()?.click();
    await vi.waitFor(() => expect(callsTo("POST session")).toHaveLength(1));
    const other = { token: "tok_other", expiresAt: inDays(25), language: "fr" };
    localStorage.setItem(SESSION_KEY, JSON.stringify(other));
    pendingSession.resolve(session("tok_1"));
    await waitForField();

    expect(sessionEntry()?.token).toBe("tok_1");
    expect(localEntry()).toEqual(other);
    expect(rememberBox()?.checked).toBe(false);

    // Another tab remembers tok_other while this tab has tok_1; remembering here only moves tok_1.
    routes["POST persistence"] = persistenceReply(inDays(30));
    rememberBox()?.click();
    await vi.waitFor(() => expect(localEntry()?.token).toBe("tok_1"));
    expect(authOf(callsTo("POST persistence")[0])).toBe("Bearer tok_1");
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(localEntry()?.expiresAt).not.toBe(other.expiresAt);
  });

  it("a 401 resuming the tab's session keeps another conversation's remembered entry and opens a fresh one", async () => {
    routes["GET config"] = () => json(enabledConfig());
    routes["POST session"] = () => session("tok_new");
    routes["GET history"] = () => json({ error: { code: "unauthorized" } }, 401);
    const other = { token: "tok_other", expiresAt: inDays(20), language: "de" };
    localStorage.setItem(SESSION_KEY, JSON.stringify(other));
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: "tok_1", expiresAt: inDays(1), language: "es" }));
    await openWidget();
    await waitForField();

    expect(sessionEntry()?.token).toBe("tok_new");
    expect(localEntry()).toEqual(other);
    expect(rememberBox()?.checked).toBe(false);
  });

  it("opens a new conversation fresh without resuming another tab's remembered entry, even while config is pending", async () => {
    const pendingConfig = deferred();
    routes["GET config"] = [
      () => json(enabledConfig()),
      () => json(makeConfig({ language: "en", languages: ["es", "en"], conversationPersistence: { days: 30 } })),
      pendingConfig.route,
    ];
    routes["POST session"] = [() => session("tok_1"), () => session("tok_2")];
    routes["GET history"] = () =>
      json({ messages: [{ role: "user", text: "Mensaje ajeno", at: "2026-12-08T10:00:00Z", complete: true }], status: { state: "active" } });
    await openWidget();
    await waitForField();
    await pickLanguage("English");
    await vi.waitFor(() => expect(callsTo("GET config")).toHaveLength(2));
    await vi.waitFor(() => expect(widgetRoot()?.getAttribute("lang")).toBe("en"));
    const other = { token: "tok_other", expiresAt: inDays(20), language: "de" };
    localStorage.setItem(SESSION_KEY, JSON.stringify(other));
    calls = [];

    activate(newButton());
    await vi.waitFor(() => expect(callsTo("GET config")).toHaveLength(1));
    pendingConfig.resolve(json(makeConfig({ language: "en", languages: ["es", "en"], conversationPersistence: { days: 30 } })));

    await vi.waitFor(() => expect(sessionEntry()?.token).toBe("tok_2"));
    expect(localEntry()).toEqual(other);
    expect(callsTo("GET history")).toHaveLength(0);
    expect(text()).not.toContain("Mensaje ajeno");
    expect(rememberBox()?.checked).toBe(false);
  });

  it("shows a normal failure and retry when the replacement session fails after a 401, never continuing with the old token", async () => {
    routes["GET config"] = () => json(enabledConfig());
    const pendingSession = deferred();
    routes["POST session"] = [() => session("tok_1"), pendingSession.route, () => session("tok_new")];
    routes["POST persistence"] = () => json({ error: { code: "unauthorized" } }, 401);
    routes["POST turn"] = textReply("Hola.");
    await openWidget();
    await waitForField();

    rememberBox()?.click();
    await vi.waitFor(() => expect(callsTo("POST session")).toHaveLength(2));
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(field()?.readOnly).toBe(true);

    pendingSession.resolve(json({ error: { code: "internal" } }, 500));
    await vi.waitFor(() => expect(text()).toContain("No se ha podido iniciar el chat. Inténtalo de nuevo."));
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();

    activate(buttonNamed("Reintentar"));
    await waitForField();
    expect(sessionEntry()?.token).toBe("tok_new");
    await sendMessage("Después");
    await vi.waitFor(() => expect(callsTo("POST turn")).toHaveLength(1));
    expect(authOf(callsTo("POST turn")[0])).toBe("Bearer tok_new");
  });

  it("retries a new conversation in fresh after /session fails, without resuming another tab's remembered entry", async () => {
    routes["GET config"] = () => json(enabledConfig());
    routes["POST session"] = [
      () => session("tok_1"),
      () => json({ error: { code: "internal" } }, 500),
      () => session("tok_new"),
    ];
    routes["POST turn"] = textReply("Hola.");
    routes["GET history"] = () =>
      json({ messages: [{ role: "user", text: "Mensaje ajeno", at: "2026-12-08T10:00:00Z", complete: true }], status: { state: "active" } });
    await openWidget();
    await waitForField();
    await sendMessage("Antes");
    await vi.waitFor(() => expect(text()).toContain("Hola."));
    const other = { token: "tok_other", expiresAt: inDays(20), language: "de" };
    localStorage.setItem(SESSION_KEY, JSON.stringify(other));
    calls = [];

    activate(newButton());

    await vi.waitFor(() => expect(text()).toContain("No se ha podido iniciar el chat. Inténtalo de nuevo."));
    expect(callsTo("POST session")).toHaveLength(1);
    expect(callsTo("GET history")).toHaveLength(0);
    expect(localEntry()).toEqual(other);
    expect(buttonNamed("Reintentar")).toBeDefined();

    activate(buttonNamed("Reintentar"));
    await waitForField();

    expect(callsTo("POST session")).toHaveLength(2);
    expect(callsTo("GET history")).toHaveLength(0);
    expect(text()).not.toContain("Mensaje ajeno");
    expect(localEntry()).toEqual(other);
    expect(sessionEntry()?.token).toBe("tok_new");
    await sendMessage("Después");
    await vi.waitFor(() => expect(text()).toContain("Hola."));
    expect(authOf(callsTo("POST turn").at(-1))).toBe("Bearer tok_new");
  });

  it("retries a failed renewal in fresh after a persistence 401, without resuming another tab's remembered entry", async () => {
    routes["GET config"] = () => json(enabledConfig());
    routes["POST session"] = [
      () => session("tok_1"),
      () => json({ error: { code: "internal" } }, 500),
      () => session("tok_new"),
    ];
    routes["POST persistence"] = () => json({ error: { code: "unauthorized" } }, 401);
    routes["POST turn"] = textReply("Hola.");
    routes["GET history"] = () =>
      json({ messages: [{ role: "user", text: "Mensaje ajeno", at: "2026-12-08T10:00:00Z", complete: true }], status: { state: "active" } });
    await openWidget();
    await waitForField();
    const other = { token: "tok_other", expiresAt: inDays(20), language: "de" };
    localStorage.setItem(SESSION_KEY, JSON.stringify(other));

    rememberBox()?.click();

    await vi.waitFor(() => expect(text()).toContain("No se ha podido iniciar el chat. Inténtalo de nuevo."));
    expect(callsTo("POST session")).toHaveLength(2);
    expect(callsTo("GET history")).toHaveLength(0);
    expect(localEntry()).toEqual(other);
    expect(buttonNamed("Reintentar")).toBeDefined();

    activate(buttonNamed("Reintentar"));
    await waitForField();

    expect(callsTo("POST session")).toHaveLength(3);
    expect(callsTo("GET history")).toHaveLength(0);
    expect(text()).not.toContain("Mensaje ajeno");
    expect(localEntry()).toEqual(other);
    expect(sessionEntry()?.token).toBe("tok_new");
    await sendMessage("Después");
    await vi.waitFor(() => expect(text()).toContain("Hola."));
    expect(authOf(callsTo("POST turn").at(-1))).toBe("Bearer tok_new");
  });

  it("retries in fresh after a history 401 whose new session fails, without resuming another tab's remembered entry", async () => {
    routes["GET config"] = () => json(enabledConfig());
    routes["POST session"] = [
      () => json({ error: { code: "internal" } }, 500),
      () => session("tok_new"),
    ];
    routes["GET history"] = () => json({ error: { code: "unauthorized" } }, 401);
    routes["POST turn"] = textReply("Hola.");
    const other = { token: "tok_other", expiresAt: inDays(20), language: "de" };
    localStorage.setItem(SESSION_KEY, JSON.stringify(other));
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: "tok_1", expiresAt: inDays(1), language: "es" }));
    await openWidget();

    await vi.waitFor(() => expect(text()).toContain("No se ha podido iniciar el chat. Inténtalo de nuevo."));
    expect(callsTo("GET history")).toHaveLength(1);
    expect(callsTo("POST session")).toHaveLength(1);
    expect(localEntry()).toEqual(other);

    activate(buttonNamed("Reintentar"));
    await waitForField();

    expect(callsTo("GET history")).toHaveLength(1);
    expect(callsTo("POST session")).toHaveLength(2);
    expect(sessionEntry()?.token).toBe("tok_new");
    expect(localEntry()).toEqual(other);
    await sendMessage("Después");
    await vi.waitFor(() => expect(text()).toContain("Hola."));
    expect(authOf(callsTo("POST turn").at(-1))).toBe("Bearer tok_new");
  });

  it("opens one replacement session when the turn's 401 arrives before the persistence 401, and resends once with the new token", async () => {
    routes["GET config"] = () => json(enabledConfig());
    const pendingSession = deferred();
    const pendingPersistence = deferred();
    const pendingTurn = deferred();
    routes["POST session"] = [() => session("tok_1"), pendingSession.route, () => session("tok_3")];
    routes["POST persistence"] = pendingPersistence.route;
    routes["POST turn"] = [pendingTurn.route, textReply("Hecho.")];
    await openWidget();
    await waitForField();
    await sendMessage("Primera");
    await vi.waitFor(() => expect(callsTo("POST turn")).toHaveLength(1));
    rememberBox()?.click();
    await vi.waitFor(() => expect(callsTo("POST persistence")).toHaveLength(1));

    pendingTurn.resolve(json({ error: { code: "unauthorized" } }, 401));

    await vi.waitFor(() => expect(callsTo("POST session")).toHaveLength(2));
    // X is retired before the replacement request awaits.
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    pendingPersistence.resolve(json({ error: { code: "unauthorized" } }, 401));
    pendingSession.resolve(session("tok_new"));

    await vi.waitFor(() => expect(text()).toContain("Hecho."));
    expect(callsTo("POST session")).toHaveLength(2);
    expect(sessionEntry()?.token).toBe("tok_new");
    expect(callsTo("POST turn").map(authOf)).toEqual(["Bearer tok_1", "Bearer tok_new"]);
  });

  it("shows a normal failure and retry in fresh when the replacement session started by a turn 401 fails, never reusing X", async () => {
    routes["GET config"] = () => json(enabledConfig());
    routes["POST session"] = [
      () => session("tok_1"),
      () => json({ error: { code: "internal" } }, 500),
      () => session("tok_new"),
    ];
    routes["POST turn"] = [() => json({ error: { code: "unauthorized" } }, 401), textReply("Hola.")];
    routes["GET history"] = () =>
      json({ messages: [{ role: "user", text: "Mensaje ajeno", at: "2026-12-08T10:00:00Z", complete: true }], status: { state: "active" } });
    await openWidget();
    await waitForField();
    const other = { token: "tok_other", expiresAt: inDays(20), language: "de" };
    localStorage.setItem(SESSION_KEY, JSON.stringify(other));
    await sendMessage("Primera");

    await vi.waitFor(() => expect(text()).toContain("No se ha podido iniciar el chat. Inténtalo de nuevo."));
    expect(callsTo("POST session")).toHaveLength(2);
    expect(callsTo("POST turn")).toHaveLength(1);
    expect(callsTo("GET history")).toHaveLength(0);
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(localEntry()).toEqual(other);

    activate(buttonNamed("Reintentar"));
    await waitForField();

    expect(callsTo("POST session")).toHaveLength(3);
    expect(callsTo("POST turn")).toHaveLength(1);
    expect(callsTo("GET history")).toHaveLength(0);
    expect(sessionEntry()?.token).toBe("tok_new");
    expect(localEntry()).toEqual(other);
    await sendMessage("Después");
    await vi.waitFor(() => expect(text()).toContain("Hola."));
    expect(authOf(callsTo("POST turn").at(-1))).toBe("Bearer tok_new");
  });

  it("ignores a late persistence 401 for the replaced token once a new session is installed", async () => {
    routes["GET config"] = () => json(enabledConfig());
    const pendingSession = deferred();
    const pendingPersistence = deferred();
    const pendingTurn = deferred();
    routes["POST session"] = [() => session("tok_1"), pendingSession.route, () => session("tok_3")];
    routes["POST persistence"] = pendingPersistence.route;
    routes["POST turn"] = [pendingTurn.route, textReply("Hecho.")];
    await openWidget();
    await waitForField();
    await sendMessage("Primera");
    await vi.waitFor(() => expect(callsTo("POST turn")).toHaveLength(1));
    rememberBox()?.click();
    await vi.waitFor(() => expect(callsTo("POST persistence")).toHaveLength(1));
    pendingTurn.resolve(json({ error: { code: "unauthorized" } }, 401));
    await vi.waitFor(() => expect(callsTo("POST session")).toHaveLength(2));

    pendingSession.resolve(session("tok_Z"));
    await vi.waitFor(() => expect(text()).toContain("Hecho."));
    pendingPersistence.resolve(json({ error: { code: "unauthorized" } }, 401));
    await vi.waitFor(() => expect(rememberBox()?.getAttribute("aria-disabled")).toBeNull());

    expect(callsTo("POST session")).toHaveLength(2);
    expect(sessionEntry()?.token).toBe("tok_Z");
    expect(callsTo("POST turn").map(authOf)).toEqual(["Bearer tok_1", "Bearer tok_Z"]);
  });

  it("ignores a pending turn's 401 while renewing the session and opens only one replacement session", async () => {
    routes["GET config"] = () => json(enabledConfig());
    const pendingSession = deferred();
    const pendingTurn = deferred();
    routes["POST session"] = [() => session("tok_1"), pendingSession.route];
    routes["POST persistence"] = () => json({ error: { code: "unauthorized" } }, 401);
    routes["POST turn"] = [pendingTurn.route, textReply("Hola.")];
    await openWidget();
    await waitForField();
    await sendMessage("Primera");
    await vi.waitFor(() => expect(callsTo("POST turn")).toHaveLength(1));

    rememberBox()?.click();
    await vi.waitFor(() => expect(callsTo("POST session")).toHaveLength(2));
    await vi.waitFor(() => expect(callsTo("POST turn")[0]?.init.signal?.aborted).toBe(true));
    pendingTurn.resolve(json({ error: { code: "unauthorized" } }, 401));
    pendingSession.resolve(session("tok_new"));
    await waitForField();
    expect(callsTo("POST session")).toHaveLength(2);
    expect(text()).not.toContain("Primera");
    expect(sessionEntry()?.token).toBe("tok_new");
    await sendMessage("Después");
    await vi.waitFor(() => expect(callsTo("POST turn")).toHaveLength(2));
    expect(authOf(callsTo("POST turn")[1])).toBe("Bearer tok_new");
  });

  it("does not rewrite another tab's remembered language while waiting for the first config before opening", async () => {
    const x = { token: "tok_X", expiresAt: inDays(20), language: "es" };
    const y = { token: "tok_Y", expiresAt: inDays(20), language: "de" };
    localStorage.setItem(SESSION_KEY, JSON.stringify(x));
    const pendingConfig = deferred();
    routes["GET config"] = pendingConfig.route;

    start(document);
    await vi.waitFor(() => expect(callsTo("GET config")).toHaveLength(1));
    localStorage.setItem(SESSION_KEY, JSON.stringify(y));
    pendingConfig.resolve(json(enabledConfig()));
    await vi.waitFor(() => expect(launcher()).not.toBeNull());

    expect(localEntry()).toEqual(y);
    expect(rememberBox()).toBeNull();
  });

  it("language changes only update this conversation's entry and never rewrite another remembered token", async () => {
    routes["GET config"] = [
      () => json(enabledConfig()),
      () => json(makeConfig({ language: "en", languages: ["es", "en"], conversationPersistence: { days: 30 } })),
    ];
    await openWidget();
    await waitForField();
    const other = { token: "tok_other", expiresAt: inDays(25), language: "de" };
    localStorage.setItem(SESSION_KEY, JSON.stringify(other));

    await pickLanguage("English");

    await vi.waitFor(() => expect(widgetRoot()?.getAttribute("lang")).toBe("en"));
    expect(sessionEntry()?.language).toBe("en");
    expect(sessionEntry()?.token).toBe("tok_1");
    expect(localEntry()).toEqual(other);
  });

  it("applies a config that disables persistence before changing language and reconciles the checkbox", async () => {
    routes["GET config"] = [
      () => json(enabledConfig()),
      () => json(makeConfig({ language: "en", languages: ["es", "en"] })),
    ];
    routes["POST persistence"] = persistenceReply(inDays(30));
    await openWidget();
    await waitForField();
    rememberBox()?.click();
    await vi.waitFor(() => expect(localEntry()?.token).toBe("tok_1"));

    await pickLanguage("English");

    await vi.waitFor(() => expect(widgetRoot()?.getAttribute("lang")).toBe("en"));
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(rememberBox()).toBeNull();
  });

  it("applies a config that enables persistence after mount and offers the control for the current session", async () => {
    routes["GET config"] = [
      () => json(makeConfig()),
      () => json(makeConfig({ language: "en", languages: ["es", "en"], conversationPersistence: { days: 30 } })),
    ];
    routes["POST persistence"] = persistenceReply(inDays(30));
    await openWidget();
    await waitForField();
    expect(rememberBox()).toBeNull();

    await pickLanguage("English");

    await vi.waitFor(() => expect(rememberBox()).not.toBeNull());
    rememberBox()?.click();
    await vi.waitFor(() => expect(localEntry()?.token).toBe("tok_1"));
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it.each([
    ["es", "Recordar esta conversación en este dispositivo"],
    ["en", "Remember this conversation on this device"],
    ["fr", "Se souvenir de cette conversation sur cet appareil"],
    ["pt", "Lembrar esta conversa neste dispositivo"],
    ["de", "Diese Unterhaltung auf diesem Gerät merken"],
    ["it", "Ricorda questa conversazione su questo dispositivo"],
  ])("explains the opt-in in %s", async (lang, label) => {
    routes["GET config"] = () => json(makeConfig({ language: lang, conversationPersistence: { days: 30 } }));
    await openWidget();
    await waitForField();
    expect(shadow().querySelector("label[for=bc-remember] b")?.textContent).toBe(label);
  });

  it("does not offer the control or write localStorage in the panel's Try view (config without the field)", async () => {
    await openWidget();
    await waitForField();
    expect(rememberBox()).toBeNull();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
  });
});

describe("welcome buttons", () => {
  const buttons: PublicConfig["texts"]["buttons"] = [
    { label: "Ver catálogo", kind: "link", value: "https://acme.example/catalogo" },
    { label: "Catálogo inseguro", kind: "link", value: "http://acme.example/catalogo" },
    { label: "Hablar de precios", kind: "message", value: "Quiero saber precios" },
  ];

  it("sends a message button as the visitor's message and then hides the buttons", async () => {
    routes["GET config"] = () => json(makeConfig({}, { buttons }));
    routes["POST turn"] = textReply("Te cuento.");
    await openWidget();
    await waitForField();

    buttonNamed("Hablar de precios")?.click();

    await vi.waitFor(() => expect(text()).toContain("Te cuento."));
    expect(bodyOf(callsTo("POST turn")[0])).toMatchObject({ text: "Quiero saber precios" });
    expect(buttonNamed("Ver catálogo")).toBeUndefined();
  });

  it("offers https links as links that open in a new tab and leaves out any other link", async () => {
    routes["GET config"] = () => json(makeConfig({}, { buttons }));
    await openWidget();

    const link = shadow().querySelector<HTMLAnchorElement>('a[href="https://acme.example/catalogo"]');
    expect(link?.textContent).toBe("Ver catálogo (se abre en otra pestaña)");
    expect(link?.target).toBe("_blank");
    expect(link?.rel).toBe("noopener noreferrer");
    expect(text()).not.toContain("Catálogo inseguro");
  });

  // The button disappears with the focus on it. happy-dom takes any focus as visible: a pointer's is not.
  it.each([
    ["a keyboard", true, () => field()],
    ["a pointer or a finger, so no phone keyboard opens", false, () => dialog()],
  ])("keeps the focus in the panel when a message button is used with %s", async (_, visible, target) => {
    routes["GET config"] = () => json(makeConfig({}, { buttons }));
    routes["POST turn"] = textReply("Te cuento.");
    await openWidget();
    await waitForField();
    const button = buttonNamed("Hablar de precios")!;
    const matches = button.matches.bind(button);
    Object.defineProperty(button, "matches", { value: (selector: string) => (selector === ":focus-visible" ? visible : matches(selector)) });

    activate(button);

    await vi.waitFor(() => expect(buttonNamed("Hablar de precios")).toBeUndefined());
    expect(focused()).toBe(target());
  });

  it("does not move the focus when the message button used never had it", async () => {
    routes["GET config"] = () => json(makeConfig({}, { buttons }));
    routes["POST turn"] = textReply("Te cuento.");
    await openWidget();
    await waitForField();
    const close = shadow().querySelector<HTMLButtonElement>(".w-x");
    close?.focus();

    // Safari does not focus a button that is clicked or tapped.
    buttonNamed("Hablar de precios")?.click();

    await vi.waitFor(() => expect(buttonNamed("Hablar de precios")).toBeUndefined());
    expect(focused()).toBe(close);
  });
});

describe("screen readers", () => {
  it("announces that a reply is coming and then the whole reply once, as plain text", async () => {
    const stream = controlledStream();
    routes["POST turn"] = () => stream.response();
    await openWidget();
    await vi.waitFor(() => expect(announced()).toBe("Cargando…"));
    await waitForField();
    const heard = recordAnnouncements();

    await sendMessage("¿Hacéis envíos?");
    // The focus was on Send, which is now disabled.
    expect(focused()).toBe(field());
    await vi.waitFor(() => expect(announced()).toBe("Escribiendo…"));
    stream.push("**Sí**, a toda");
    await vi.waitFor(() => expect(text()).toContain("Sí, a toda"));
    stream.push(" España.");
    stream.end();

    await vi.waitFor(() => expect(announced()).toBe("Sí, a toda España."));
    expect(heard.filter(Boolean)).toEqual(["Escribiendo…", "Sí, a toda España."]);
    expect(log()?.getAttribute("aria-live")).toBe("off");
    expect(log()?.getAttribute("aria-label")).toBe("Conversación");
  });

  it("announces a cut reply, and the same failure again when it repeats", async () => {
    const stream = controlledStream();
    routes["POST turn"] = [() => stream.response(), () => json({}, 500), () => json({}, 500)];
    await openWidget();

    await sendMessage("Cuéntame más");
    stream.push("El casco urbano sirve");
    await vi.waitFor(() => expect(text()).toContain("El casco urbano sirve"));
    stream.fail();
    await vi.waitFor(() =>
      expect(announced()).toBe("Respuesta incompleta. No se ha podido enviar el mensaje. Inténtalo de nuevo."),
    );

    activate(buttonNamed("Reintentar"));
    expect(focused()).toBe(field());
    const failure = "No se ha podido enviar el mensaje. Inténtalo de nuevo.";
    await vi.waitFor(() => expect(announced()).toBe(failure));
    const heard = recordAnnouncements();
    activate(buttonNamed("Reintentar"));
    await vi.waitFor(() => expect(heard.at(-1)).toBe(failure));
    expect(heard).toContain("");
  });

  it("announces why the field went away and adds it to the dialog's description", async () => {
    routes["POST turn"] = () => json({ error: { code: "not_active" }, status: { state: "paused" } }, 409);
    await openWidget();

    await sendMessage("Hola");

    await vi.waitFor(() => expect(announced()).toBe("Este chat está en pausa. Vuelve más tarde."));
    expect(field()).toBeNull();
    const described = (dialog()?.getAttribute("aria-describedby") ?? "").split(" ");
    expect(described.map((id) => shadow().getElementById(id)?.textContent)).toEqual([
      "IA Hablas con un asistente de IA de Acme Cycles.",
      "Este chat está en pausa. Vuelve más tarde.",
    ]);
    await vi.waitFor(() => expect(focused()).toBe(dialog()));
  });

  it("announces a failed start and keeps the focus in the panel through the retry", async () => {
    routes["POST session"] = [() => json({}, 500), () => session()];
    await openWidget();
    await vi.waitFor(() => expect(announced()).toBe("No se ha podido iniciar el chat. Inténtalo de nuevo."));

    activate(buttonNamed("Reintentar"));

    await waitForField();
    await vi.waitFor(() => expect(focused()).toBe(field()));
  });

  it("explains a rate-limited start with the wait, and offers the retry only once it has passed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    routes["POST session"] = [
      () => json({ error: { code: "rate_limited" } }, 429, { "Retry-After": "3122" }),
      () => session(),
    ];
    await openWidget();
    const limited = "Ahora mismo no se pueden abrir más chats. Vuelve a intentarlo en unos 52 minutos.";
    await vi.waitFor(() => expect(text()).toContain(limited));
    await vi.waitFor(() => expect(announced()).toBe(limited));
    expect(buttonNamed("Reintentar")).toBeUndefined();

    await vi.advanceTimersByTimeAsync(3_121_000);
    expect(buttonNamed("Reintentar")).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_000);

    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());
    activate(buttonNamed("Reintentar"));
    await waitForField();
  });

  it("does not repeat an announcement when the chat is closed and reopened", async () => {
    routes["POST turn"] = textReply("Hecho.");
    await openWidget();
    await sendMessage("Hola");
    await vi.waitFor(() => expect(announced()).toBe("Hecho."));
    pressEscape(field());
    await vi.waitFor(() => expect(dialog()).toBeNull());

    launcher()?.click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    const heard = recordAnnouncements();
    // Longer than the region's own delay.
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(heard).toEqual([]);
    expect(announced()).toBe("");
  });

  it("says who wrote each message, in the widget's language", async () => {
    document.documentElement.lang = "en";
    routes["GET config"] = () => json(makeConfig({ language: "en" }, { welcome: "Hello" }));
    routes["POST turn"] = textReply("Yes.");
    await openWidget();
    expect(field()?.getAttribute("aria-describedby")).toBe("bc-privacy");

    await sendMessage("Do you ship?");

    await vi.waitFor(() => expect(announced()).toBe("Yes."));
    expect([...shadow().querySelectorAll(".msg")].map((message) => message.textContent)).toEqual([
      "Assistant: Hello",
      "You: Do you ship?",
      "Assistant: Yes.",
    ]);
    // The privacy layer describes the field only until the first message.
    expect(field()?.hasAttribute("aria-describedby")).toBe(false);
  });

  it("names the box of a reply's table and says that its links open a new tab", async () => {
    routes["POST turn"] = textReply("| Ref |\n|---|\n| [A1](https://acme.example/a1) |");
    await openWidget();

    await sendMessage("Precios");

    await vi.waitFor(() => expect(announced()).toBe("Ref; A1"));
    const box = log()?.querySelector(".md-table");
    expect(box?.getAttribute("tabindex")).toBe("0");
    expect(box?.getAttribute("role")).toBe("region");
    expect(box?.getAttribute("aria-label")).toBe("Tabla");
    expect(box?.querySelector("a")?.textContent).toBe("A1 (se abre en otra pestaña)");
  });
});

describe("keyboard and small screens", () => {
  it("closes on Escape with the focus on the launcher", async () => {
    await openWidget();
    launcher()?.focus();

    pressEscape(launcher());

    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(focused()).toBe(launcher());
  });

  it("follows a growing reply only while the visitor is reading its end", async () => {
    const stream = controlledStream();
    routes["POST turn"] = () => stream.response();
    await openWidget();
    await sendMessage("Hola");
    // happy-dom has no layout: give the body a scrollable size.
    const body = log()?.parentElement as HTMLElement;
    Object.defineProperty(body, "scrollHeight", { value: 1000 });
    Object.defineProperty(body, "clientHeight", { value: 200 });

    body.scrollTop = 100;
    body.dispatchEvent(new Event("scroll"));
    stream.push("uno");
    await vi.waitFor(() => expect(text()).toContain("uno"));
    expect(body.scrollTop).toBe(100);

    body.scrollTop = 790;
    body.dispatchEvent(new Event("scroll"));
    stream.push(" dos");
    await vi.waitFor(() => expect(text()).toContain("uno dos"));
    expect(body.scrollTop).toBe(1000);
    stream.end();
  });

  it.each([
    ["a phone", { width: 375, height: 700 }],
    ["a short screen", { width: 900, height: 400 }],
  ])("opens as a modal dialog on %s and closes on its cancel", async (_, viewport) => {
    setViewport(viewport);
    const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal");

    await openWidget();

    expect(showModal).toHaveBeenCalledTimes(1);
    dialog()?.dispatchEvent(new Event("cancel", { cancelable: true }));
    await vi.waitFor(() => expect(dialog()).toBeNull());
  });

  it("focuses the panel, not the field, when it does not fit, so it opens at the AI notice", async () => {
    // happy-dom has no layout: make the panel overflow.
    Object.defineProperty(HTMLDialogElement.prototype, "scrollHeight", { configurable: true, get: () => 400 });
    try {
      setViewport({ width: 320, height: 256 });

      await openWidget();
      await waitForField();

      expect(focused()).toBe(dialog());
    } finally {
      Reflect.deleteProperty(HTMLDialogElement.prototype, "scrollHeight");
    }
  });

  it("is not modal on a large screen and changes mode with the viewport, keeping the focus", async () => {
    const show = vi.spyOn(HTMLDialogElement.prototype, "show");
    const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    await openWidget();
    await waitForField();
    expect(show).toHaveBeenCalledTimes(1);
    expect(showModal).not.toHaveBeenCalled();
    const close = shadow().querySelector<HTMLButtonElement>(".w-x");
    close?.focus();

    setViewport({ width: 375 });

    await vi.waitFor(() => expect(showModal).toHaveBeenCalledTimes(1));
    expect(dialog()?.open).toBe(true);
    expect(focused()).toBe(close);
  });
});

describe("images in an answer", () => {
  const ANSWER = "Here it is:\n\n![A lamp](https://img.example.com/lamp.png)\n\n![another](https://other.example/b.png)";

  it("loads a picture of a listed host once the answer is complete, and links to any other", async () => {
    const stream = controlledStream();
    routes["GET config"] = () => json(makeConfig({ imageHosts: ["img.example.com"] }));
    routes["POST turn"] = stream.response;
    await openWidget();
    await sendMessage("Show me the lamp");
    stream.push(ANSWER);
    await vi.waitFor(() => expect(log()?.querySelector("span.md-img")?.textContent).toBe("A lamp"));
    expect(log()?.querySelector("img")).toBeNull();

    stream.end();
    await vi.waitFor(() => expect(log()?.querySelector("img")?.getAttribute("src")).toBe("https://img.example.com/lamp.png"));
    expect(log()?.querySelector("img")?.getAttribute("alt")).toBe("A lamp");
    expect(log()?.querySelectorAll("img")).toHaveLength(1);
    expect(log()?.querySelector("a")?.getAttribute("href")).toBe("https://other.example/b.png");
    await vi.waitFor(() => expect(announced()).toContain("A lamp"));
  });

  it("still answers with a configuration that names no hosts, as an older server's", async () => {
    const { imageHosts: _none, ...older } = makeConfig();
    routes["GET config"] = () => json(older);
    routes["POST turn"] = textReply(ANSWER);
    await openWidget();
    await sendMessage("Show me the lamp");
    await vi.waitFor(() => expect(log()?.querySelectorAll("a")).toHaveLength(2));
    expect(log()?.querySelector("img")).toBeNull();
  });
});
/** The host as the page sees it: with the widget's methods once it is ready. */
const widget = () => document.querySelector<HTMLElement & Partial<PageControls>>(HOST_TAG);
const PAGE_EVENTS = ["ready", "opened", "closed", "conversation-started", "contact-saved"];

/** Every widget event that reaches a listener on window from now on. */
function recordPageEvents(): { name: string; detail: unknown }[] {
  const heard: { name: string; detail: unknown }[] = [];
  const listen = (event: Event) => heard.push({ name: event.type.replace("bubblechat:", ""), detail: (event as CustomEvent).detail });
  for (const name of PAGE_EVENTS) window.addEventListener(`bubblechat:${name}`, listen);
  onTestFinished(() => {
    for (const name of PAGE_EVENTS) window.removeEventListener(`bubblechat:${name}`, listen);
  });
  return heard;
}
const names = (heard: { name: string }[]) => heard.map((event) => event.name);

/** Whether the page runs inside a click or key press of the visitor; happy-dom has no `navigator.userActivation`. */
const setActivation = (isActive: boolean) => Object.defineProperty(navigator, "userActivation", { configurable: true, value: { isActive } });

async function readyWidget() {
  const heard = recordPageEvents();
  start(document);
  await vi.waitFor(() => expect(names(heard)).toContain("ready"));
  return heard;
}

describe("the page's JavaScript API", () => {
  it("gives the page its methods and a single ready once the config loaded, naming only the appearance and the language", async () => {
    let answer!: (response: Response) => void;
    routes["GET config"] = () => new Promise((resolve) => (answer = resolve));
    const heard = recordPageEvents();
    start(document);
    start(document);
    await vi.waitFor(() => expect(callsTo("GET config")).toHaveLength(1));

    expect(widget()?.open).toBeUndefined();
    answer(json(makeConfig()));

    await vi.waitFor(() => expect(heard).toHaveLength(1));
    expect(heard).toEqual([{ name: "ready", detail: { appearanceId: "app_1", language: "es" } }]);
    expect(launcher()).not.toBeNull();
    for (const method of ["open", "close", "toggle", "send", "isOpen"] as const) expect(typeof widget()?.[method]).toBe("function");
    expect(widget()?.isOpen?.()).toBe(false);
  });

  it("sends no ready when the config is refused", async () => {
    routes["GET config"] = () => json({ error: { code: "origin_denied" } }, 403);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const heard = recordPageEvents();

    start(document);
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());

    expect(heard).toEqual([]);
    expect(widget()?.open).toBeUndefined();
  });

  it.each([
    ["no click or key press of the visitor", () => setActivation(false)],
    ["a browser without navigator.userActivation", () => {}],
  ])("does not open, send or store anything with %s, and says why in the console", async (_, activation) => {
    activation();
    const heard = await readyWidget();
    const writes = recordStorageWrites();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(widget()?.open?.()).toBe(false);
    expect(widget()?.toggle?.()).toBe(false);
    expect(widget()?.send?.("Hola")).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(warn.mock.calls.map(([message]) => String(message).match(/^BubbleChat: (\w+)\(\)/)?.[1])).toEqual(["open", "toggle", "send"]);
    expect(dialog()).toBeNull();
    expect(widget()?.isOpen?.()).toBe(false);
    expect(callsTo("POST session")).toHaveLength(0);
    expect(callsTo("POST turn")).toHaveLength(0);
    expect(writes).toEqual([]);
    expect(names(heard)).toEqual(["ready"]);
  });

  it("closes without a click of the visitor, by close() or toggle(), and refuses open() without one even when open", async () => {
    setActivation(true);
    const heard = await readyWidget();
    expect(widget()?.open?.()).toBe(true);
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    setActivation(false);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(widget()?.open?.()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(widget()?.close?.()).toBe(true);
    await vi.waitFor(() => expect(dialog()).toBeNull());
    setActivation(true);
    widget()?.open?.();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    setActivation(false);
    expect(widget()?.toggle?.()).toBe(true);

    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(names(heard)).toEqual(["ready", "opened", "closed", "opened", "closed"]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("starts one conversation when the page opens, closes and sends before the chat renders again", async () => {
    let answer!: (response: Response) => void;
    routes["POST session"] = () => new Promise((resolve) => (answer = resolve));
    routes["POST turn"] = textReply("Te cuento.");
    setActivation(true);
    const heard = await readyWidget();
    const host = widget();

    expect(host?.open?.()).toBe(true);
    expect(host?.close?.()).toBe(true);
    expect(host?.send?.("Hola")).toBe(true);
    await vi.waitFor(() => expect(callsTo("POST session")).toHaveLength(1));
    answer(session());

    await vi.waitFor(() => expect(text()).toContain("Te cuento."));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(callsTo("POST session")).toHaveLength(1);
    expect(callsTo("POST turn")).toHaveLength(1);
    expect(names(heard)).toEqual(["ready", "opened", "closed", "opened", "conversation-started"]);
  });

  it("tells the page each time the chat opens or closes, from the launcher, the ×, Escape or its methods", async () => {
    setActivation(true);
    const heard = await readyWidget();

    expect(widget()?.open?.()).toBe(true);
    // Opened by the page as by the launcher: the session starts and the field takes the focus.
    await vi.waitFor(() => expect(focused()).toBe(field()));
    expect(callsTo("POST session")).toHaveLength(1);
    expect(widget()?.isOpen?.()).toBe(true);
    expect(widget()?.open?.()).toBe(true);
    shadow().querySelector<HTMLButtonElement>(".w-x")?.click();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    launcher()?.click();
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    pressEscape(field());
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(widget()?.toggle?.()).toBe(true);
    expect(widget()?.toggle?.()).toBe(true);
    launcher()?.click();
    expect(widget()?.close?.()).toBe(true);
    expect(widget()?.close?.()).toBe(true);

    expect(names(heard)).toEqual(["ready", "opened", "closed", "opened", "closed", "opened", "closed", "opened", "closed"]);
    expect(widget()?.isOpen?.()).toBe(false);
    expect(new Set(heard.map((event) => JSON.stringify(event.detail)))).toEqual(new Set(['{"appearanceId":"app_1","language":"es"}']));
    expect(callsTo("POST session")).toHaveLength(1);
  });

  it("names the language the interface has when the event goes out", async () => {
    routes["GET config"] = [spanishConfig, () => json(frenchConfig())];
    setActivation(true);
    const heard = await readyWidget();
    widget()?.open?.();
    await waitForField();

    await pickLanguage("Français");
    await vi.waitFor(() => expect(widgetRoot()?.getAttribute("lang")).toBe("fr"));
    widget()?.close?.();

    expect(heard.at(-1)).toEqual({ name: "closed", detail: { appearanceId: "app_1", language: "fr" } });
  });

  it("leaves the focus on the page's own control when the page closes the chat with it", async () => {
    setActivation(true);
    await readyWidget();
    const control = document.createElement("button");
    document.body.append(control);
    onTestFinished(() => control.remove());
    widget()?.open?.();
    await vi.waitFor(() => expect(focused()).toBe(field()));

    control.focus();
    widget()?.close?.();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(document.activeElement).toBe(control);
  });

  it("sends the page's message as the visitor's: it opens the chat, waits for the conversation and tells the page it started", async () => {
    let answer!: (response: Response) => void;
    routes["POST session"] = [() => new Promise((resolve) => (answer = resolve)), () => session("tok_2")];
    routes["POST turn"] = [textReply("Te cuento."), textReply("Sí."), textReply("Hola de nuevo.")];
    setActivation(true);
    const heard = await readyWidget();

    expect(widget()?.send?.("  Quiero saber precios  ")).toBe(true);
    // Accepted once: a second one waits for nothing while the first does.
    expect(widget()?.send?.("Otra")).toBe(false);
    await vi.waitFor(() => expect(callsTo("POST session")).toHaveLength(1));
    expect(callsTo("POST turn")).toHaveLength(0);
    answer(session());

    await vi.waitFor(() => expect(text()).toContain("Te cuento."));
    expect(bodyOf(callsTo("POST turn")[0])).toEqual({ text: "Quiero saber precios", language: "es", epilogue: true });
    expect(log()?.querySelector(".msg-me")?.textContent).toBe("Tú: Quiero saber precios");
    expect(names(heard)).toEqual(["ready", "opened", "conversation-started"]);
    expect(heard.at(-1)?.detail).toEqual({ appearanceId: "app_1", language: "es" });

    await sendMessage("¿Y los envíos?");
    await vi.waitFor(() => expect(text()).toContain("Sí."));
    expect(names(heard)).toEqual(["ready", "opened", "conversation-started"]);

    activate(newButton());
    await vi.waitFor(() => expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_2"));
    expect(names(heard)).toEqual(["ready", "opened", "conversation-started"]);
    expect(widget()?.send?.("Hola")).toBe(true);
    await vi.waitFor(() => expect(text()).toContain("Hola de nuevo."));
    expect(names(heard)).toEqual(["ready", "opened", "conversation-started", "conversation-started"]);
  });

  it("refuses a page's message the field would refuse, or one while a reply is coming", async () => {
    const stream = controlledStream();
    routes["POST turn"] = () => stream.response();
    setActivation(true);
    await readyWidget();

    expect(widget()?.send?.("   ")).toBe(false);
    expect(widget()?.send?.("a".repeat(2001))).toBe(false);
    expect(widget()?.send?.(42 as unknown as string)).toBe(false);
    expect(dialog()).toBeNull();
    expect(callsTo("POST session")).toHaveLength(0);

    expect(widget()?.send?.(`  ${"a".repeat(2000)}  `)).toBe(true);
    await vi.waitFor(() => expect(callsTo("POST turn")).toHaveLength(1));
    await vi.waitFor(() => expect(log()?.getAttribute("aria-busy")).toBe("true"));
    expect(widget()?.send?.("Otra")).toBe(false);
    stream.push("Vale.");
    stream.end();
    await vi.waitFor(() => expect(log()?.hasAttribute("aria-busy")).toBe(false));
    expect(callsTo("POST turn")).toHaveLength(1);
  });

  it("drops the page's message when the visitor closes the chat before it is ready", async () => {
    let answer!: (response: Response) => void;
    routes["POST session"] = () => new Promise((resolve) => (answer = resolve));
    setActivation(true);
    await readyWidget();
    expect(widget()?.send?.("Hola")).toBe(true);
    await vi.waitFor(() => expect(callsTo("POST session")).toHaveLength(1));

    shadow().querySelector<HTMLButtonElement>(".w-x")?.click();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    answer(session());
    await vi.waitFor(() => expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(callsTo("POST turn")).toHaveLength(0);
  });

  it("refuses the page's message, without opening the chat, when the config already says the bot is not active", async () => {
    routes["GET config"] = () => json(makeConfig({ status: { state: "paused" } }));
    setActivation(true);
    const heard = await readyWidget();

    expect(widget()?.send?.("Hola")).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(dialog()).toBeNull();
    expect(callsTo("POST session")).toHaveLength(0);
    expect(callsTo("POST turn")).toHaveLength(0);
    expect(names(heard)).toEqual(["ready"]);
  });

  it("drops the page's message when the chat cannot take it", async () => {
    routes["POST session"] = () => json({ token: null, expiresAt: null, status: { state: "paused" } });
    setActivation(true);
    const heard = await readyWidget();

    expect(widget()?.send?.("Hola")).toBe(true);
    await vi.waitFor(() => expect(shadow().querySelector(".w-status")).not.toBeNull());
    expect(widget()?.send?.("Hola")).toBe(false);

    expect(callsTo("POST turn")).toHaveLength(0);
    expect(names(heard)).toEqual(["ready", "opened"]);
  });

  const question = { role: "user", text: "¿Tenéis cascos?", at: "2026-12-08T10:00:00Z", complete: true };
  const answer = { role: "assistant", text: "Sí, de 24 V.", at: "2026-12-08T10:00:02Z", complete: true };

  it.each([
    ["with the visitor's messages", [question, answer], ["ready", "opened"]],
    // The history leaves the question out when the answer alone is over its size limit.
    ["whose history only carries an answer", [answer], ["ready", "opened"]],
    ["without any message yet", [], ["ready", "opened", "conversation-started"]],
  ])("tells the page a resumed conversation %s started only if nothing was said in it yet", async (_, messages, expected) => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: "tok_old", expiresAt: "2099-01-01T00:00:00Z" }));
    routes["GET history"] = () => json({ messages, status: { state: "active" } });
    routes["POST turn"] = textReply("Claro.");
    setActivation(true);
    const heard = await readyWidget();
    widget()?.open?.();

    await sendMessage("¿De qué tallas?");

    await vi.waitFor(() => expect(text()).toContain("Claro."));
    expect(callsTo("POST session")).toHaveLength(0);
    expect(names(heard)).toEqual(expected);
  });

  it("counts the conversation that a renewed session opens mid-turn", async () => {
    routes["POST session"] = [() => session("tok_1"), () => session("tok_2")];
    routes["POST turn"] = [textReply("Hola."), () => json({ error: { code: "unauthorized" } }, 401), textReply("Hecho.")];
    const heard = recordPageEvents();
    await openWidget();
    await sendMessage("Hola");
    await vi.waitFor(() => expect(text()).toContain("Hola."));

    await sendMessage("Otra cosa");

    await vi.waitFor(() => expect(text()).toContain("Hecho."));
    expect(names(heard).filter((name) => name === "conversation-started")).toHaveLength(2);
  });
});

describe("the epilogue of a reply", () => {
  it("is never shown or announced, and tells the page once per conversation that the contact was saved", async () => {
    const stream = controlledStream();
    routes["POST turn"] = [() => stream.response(), textReply('Corregido.\u001e{"contact":"created"}')];
    const heard = recordPageEvents();
    await openWidget();
    await waitForField();
    const announcements = recordAnnouncements();

    await sendMessage("Llamadme al 600 000 000");
    stream.push("Te llamamos ");
    stream.push('mañana.\u001e{"cont');
    await vi.waitFor(() => expect(text()).toContain("Te llamamos mañana."));
    expect(text()).not.toContain("\u001e");
    expect(text()).not.toContain("{");
    expect(names(heard)).not.toContain("contact-saved");
    stream.push('act":"created"}');
    stream.end();

    await vi.waitFor(() => expect(announced()).toBe("Te llamamos mañana."));
    expect(log()?.lastElementChild?.textContent).toBe("Asistente: Te llamamos mañana.");
    expect(announcements.filter((heardText) => heardText.includes("{") || heardText.includes("\u001e"))).toEqual([]);
    expect(heard.at(-1)).toEqual({ name: "contact-saved", detail: { appearanceId: "app_1", language: "es" } });

    await sendMessage("Mejor el 600 000 001");
    await vi.waitFor(() => expect(text()).toContain("Corregido."));
    expect(names(heard).filter((name) => name === "contact-saved")).toHaveLength(1);
  });

  it.each([
    ["keys it does not know", '{"ref":"m_1"}'],
    ["JSON it cannot read", '{"contact":'],
  ])("is ignored with %s, and the answer stands", async (_, epilogue) => {
    routes["POST turn"] = textReply(`Hecho.\u001e${epilogue}`);
    const heard = recordPageEvents();
    await openWidget();

    await sendMessage("Hola");

    await vi.waitFor(() => expect(announced()).toBe("Hecho."));
    expect(log()?.lastElementChild?.textContent).toBe("Asistente: Hecho.");
    expect(names(heard)).toEqual(["ready", "opened", "conversation-started"]);
  });

  it("is left out of a reply cut while it arrived, and says nothing of the contact", async () => {
    const stream = controlledStream();
    routes["POST turn"] = () => stream.response();
    const heard = recordPageEvents();
    await openWidget();

    await sendMessage("Llamadme");
    stream.push('Te llamamos.\u001e{"contact":"created"');
    await vi.waitFor(() => expect(text()).toContain("Te llamamos."));
    stream.fail();

    await vi.waitFor(() => expect(text()).toContain("Respuesta incompleta"));
    expect(log()?.querySelector(".msg-bot")?.textContent).toBe("Asistente: Te llamamos.Respuesta incompleta");
    expect(announced()).not.toContain("{");
    expect(names(heard)).not.toContain("contact-saved");
  });
});

describe("taken away by the page, for the page's API", () => {
  it("takes back its methods and tells the page nothing more, even of a turn that ends afterwards", async () => {
    let answer!: (response: Response) => void;
    routes["POST turn"] = () => new Promise((resolve) => (answer = resolve));
    setActivation(true);
    const heard = await readyWidget();
    widget()?.open?.();
    await sendMessage("Llamadme");
    await vi.waitFor(() => expect(callsTo("POST turn")).toHaveLength(1));
    const host = widget();

    host?.dispatchEvent(new Event(UNMOUNT_EVENT));
    answer(new Response('Te llamamos.\u001e{"contact":"created"}', { status: 200 }));
    await new Promise((resolve) => setTimeout(resolve, 50));

    for (const method of ["open", "close", "toggle", "send", "isOpen"] as const) expect(host?.[method]).toBeUndefined();
    expect(names(heard)).toEqual(["ready", "opened"]);
  });

  it("leaves a method the page kept a reference to without effect, before the chat was opened or once it was ready", async () => {
    setActivation(true);
    await readyWidget();
    const { open, toggle, send } = widget() ?? {};
    const host = widget();

    host?.dispatchEvent(new Event(UNMOUNT_EVENT));
    const writes = recordStorageWrites();
    expect([open?.(), toggle?.(), send?.("Hola")]).toEqual([false, false, false]);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(callsTo("POST session")).toHaveLength(0);
    expect(writes).toEqual([]);
  });

  it("does not send a turn through a kept reference to send() once the tree is gone", async () => {
    setActivation(true);
    await readyWidget();
    widget()?.open?.();
    await waitForField();
    const { send, isOpen } = widget() ?? {};

    widget()?.dispatchEvent(new Event(UNMOUNT_EVENT));
    expect(send?.("Hola")).toBe(false);
    expect(isOpen?.()).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(callsTo("POST turn")).toHaveLength(0);
  });

  it("mounts nothing when the page takes it away while the config loads, even with the host still in the page", async () => {
    let answer!: (response: Response) => void;
    routes["GET config"] = () => new Promise((resolve) => (answer = resolve));
    const heard = recordPageEvents();
    start(document);
    await vi.waitFor(() => expect(callsTo("GET config")).toHaveLength(1));

    widget()?.dispatchEvent(new Event(UNMOUNT_EVENT));
    answer(json(makeConfig()));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(widget()?.shadowRoot?.childNodes).toHaveLength(0);
    expect(widget()?.open).toBeUndefined();
    expect(heard).toEqual([]);
  });

  it("gives a new mount its own ready and methods, and leaves none working on the host it took away", async () => {
    setActivation(true);
    const heard = await readyWidget();
    const first = widget();
    const keptOpen = first?.open;
    first?.dispatchEvent(new Event(UNMOUNT_EVENT));
    first?.remove();

    start(document);
    await vi.waitFor(() => expect(names(heard)).toEqual(["ready", "ready"]));
    const second = widget();

    expect(second).not.toBe(first);
    expect(first?.open).toBeUndefined();
    expect(keptOpen?.()).toBe(false);
    expect(second?.open?.()).toBe(true);
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(names(heard)).toEqual(["ready", "ready", "opened"]);
    expect(callsTo("POST session")).toHaveLength(1);
  });
});

describe("answer feedback", () => {
  const REF = "r".repeat(32);

  it("shows nothing with an old config without the setting", async () => {
    const { feedbackEnabled: _off, ...oldConfig } = makeConfig();
    routes["GET config"] = () => json(oldConfig);
    routes["POST turn"] = replyWith("Hola.", REF);
    await openWidget();
    await sendMessage("Pregunta");
    await vi.waitFor(() => expect(text()).toContain("Hola."));
    expect(feedbackButtons()).toHaveLength(0);
    expect(callsTo("POST feedback")).toHaveLength(0);
  });

  it("shows nothing when the setting is off", async () => {
    routes["GET config"] = () => json(makeConfig({ feedbackEnabled: false }));
    routes["POST turn"] = replyWith("Hola.", REF);
    await openWidget();
    await sendMessage("Pregunta");
    await vi.waitFor(() => expect(text()).toContain("Hola."));
    expect(feedbackButtons()).toHaveLength(0);
    expect(callsTo("POST feedback")).toHaveLength(0);
  });

  it("shows nothing when the server does not send a reference with the turn", async () => {
    routes["GET config"] = () => json(makeConfig({ feedbackEnabled: true }));
    routes["POST turn"] = textReply("Sin ref.");
    await openWidget();
    await sendMessage("Pregunta");
    await vi.waitFor(() => expect(text()).toContain("Sin ref."));
    expect(feedbackButtons()).toHaveLength(0);
    expect(callsTo("POST feedback")).toHaveLength(0);
  });

  it("paints the feedback group on stored assistant answers from history, with the stored choice", async () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: "tok_old", expiresAt: "2099-01-01T00:00:00Z" }));
    routes["GET config"] = () => json(makeConfig({ feedbackEnabled: true }));
    routes["GET history"] = () =>
      json({
        messages: [
          { role: "user", text: "¿Tenéis cascos?", at: "2026-12-08T10:00:00Z", complete: true },
          { role: "assistant", text: "Sí, de 24 V.", at: "2026-12-08T10:00:02Z", complete: true, ref: REF, feedback: "positive" },
          { role: "assistant", text: "Respuesta antigua.", at: "2026-12-08T10:00:03Z", complete: true },
        ],
        status: { state: "active" },
      });

    await openWidget();

    await vi.waitFor(() => expect(feedbackButtons()).toHaveLength(2));
    expect(feedbackGroup()?.getAttribute("aria-label")).toBe("Valora esta respuesta");
    expect(feedbackButtons().map((button) => [button.getAttribute("aria-label"), button.getAttribute("aria-pressed")])).toEqual([
      ["Respuesta útil", "true"],
      ["Respuesta no útil", "false"],
    ]);
    // Only the one stored answer gets feedback controls: not the welcome message or visitor bubbles.
    expect(shadow().querySelectorAll(".w-feedback")).toHaveLength(1);
    expect(log()?.querySelectorAll(".msg-me .w-feedback")).toHaveLength(0);
  });

  it("reads the turn reference, shows the controls only after streaming, and sends, changes and removes the rating", async () => {
    routes["GET config"] = () => json(makeConfig({ feedbackEnabled: true }));
    const stream = controlledStream(REF);
    routes["POST turn"] = () => stream.response();
    routes["POST feedback"] = () => json({ value: "positive" });
    await openWidget();

    await sendMessage("Hola");
    await vi.waitFor(() => expect(text()).toContain("Escribiendo…"));
    expect(feedbackButtons()).toHaveLength(0);
    stream.push("Hola, ");
    await vi.waitFor(() => expect(text()).toContain("Hola, "));
    expect(feedbackButtons()).toHaveLength(0);
    stream.push("¿qué tal?");
    stream.end();
    await vi.waitFor(() => expect(feedbackButtons()).toHaveLength(2));

    activate(feedbackButtons()[0] ?? null);
    await vi.waitFor(() => expect(callsTo("POST feedback")).toHaveLength(1));
    const first = callsTo("POST feedback")[0];
    expect(bodyOf(first)).toEqual({ ref: REF, value: "positive" });
    expect(authOf(first)).toBe("Bearer tok_1");
    await vi.waitFor(() => expect(feedbackButtons()[0]?.getAttribute("aria-pressed")).toBe("true"));
    await vi.waitFor(() => expect(feedbackButtons()[0]?.getAttribute("aria-disabled")).toBeNull());

    routes["POST feedback"] = () => json({ value: "negative" });
    activate(feedbackButtons()[1] ?? null);
    await vi.waitFor(() => expect(callsTo("POST feedback")).toHaveLength(2));
    expect(bodyOf(callsTo("POST feedback")[1])).toEqual({ ref: REF, value: "negative" });
    await vi.waitFor(() => expect(feedbackButtons()[1]?.getAttribute("aria-pressed")).toBe("true"));
    expect(feedbackButtons()[0]?.getAttribute("aria-pressed")).toBe("false");
    await vi.waitFor(() => expect(feedbackButtons()[1]?.getAttribute("aria-disabled")).toBeNull());

    routes["POST feedback"] = () => json({ value: null });
    activate(feedbackButtons()[1] ?? null);
    await vi.waitFor(() => expect(callsTo("POST feedback")).toHaveLength(3));
    expect(bodyOf(callsTo("POST feedback")[2])).toEqual({ ref: REF, value: null });
    await vi.waitFor(() => expect(feedbackButtons()[1]?.getAttribute("aria-pressed")).toBe("false"));
  });

  it("keeps the focus on the pressed button while saving and ignores a second press", async () => {
    routes["GET config"] = () => json(makeConfig({ feedbackEnabled: true }));
    routes["POST turn"] = replyWith("Hola.", REF);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => (release = resolve));
    routes["POST feedback"] = async () => {
      await pending;
      return json({ value: "positive" });
    };
    await openWidget();
    await sendMessage("Hola");
    await vi.waitFor(() => expect(feedbackButtons()).toHaveLength(2));

    const pressed = feedbackButtons()[0] ?? null;
    activate(pressed);
    await vi.waitFor(() => expect(pressed?.getAttribute("aria-disabled")).toBe("true"));
    expect(focused()).toBe(pressed);
    expect(pressed?.disabled).toBe(false);
    pressed?.click();
    expect(callsTo("POST feedback")).toHaveLength(1);

    release();
    await vi.waitFor(() => expect(pressed?.getAttribute("aria-pressed")).toBe("true"));
    await vi.waitFor(() => expect(pressed?.getAttribute("aria-disabled")).toBeNull());
    expect(focused()).toBe(pressed);
  });

  it.each([401, 404])("does not ask to retry when the rating endpoint answers %s", async (status) => {
    routes["GET config"] = () => json(makeConfig({ feedbackEnabled: true }));
    routes["POST turn"] = replyWith("Hola.", REF);
    routes["POST feedback"] = () => json({ error: { code: status === 401 ? "unauthorized" : "not_found" } }, status);
    await openWidget();
    await sendMessage("Hola");
    await vi.waitFor(() => expect(feedbackButtons()).toHaveLength(2));

    activate(feedbackButtons()[0] ?? null);

    const unavailable = "Esta respuesta ya no se puede valorar.";
    await vi.waitFor(() => expect(text()).toContain(unavailable));
    expect(text()).not.toContain("Inténtalo de nuevo.");
    await vi.waitFor(() => expect(announced()).toContain(unavailable));
    expect(feedbackButtons()[0]?.getAttribute("aria-pressed")).toBe("false");
    expect(feedbackButtons()[0]?.getAttribute("aria-disabled")).toBe("true");
    feedbackButtons()[0]?.click();
    expect(callsTo("POST feedback")).toHaveLength(1);
  });

  it("reverts the choice, shows the error and announces it when saving fails, without adding a turn error", async () => {
    routes["GET config"] = () => json(makeConfig({ feedbackEnabled: true }));
    routes["POST turn"] = replyWith("Hola.", REF);
    routes["POST feedback"] = () => json({ error: { code: "internal" } }, 500);
    await openWidget();
    await sendMessage("Hola");
    await vi.waitFor(() => expect(feedbackButtons()).toHaveLength(2));

    activate(feedbackButtons()[0] ?? null);

    await vi.waitFor(() => expect(text()).toContain("No se ha podido guardar la valoración. Inténtalo de nuevo."));
    expect(feedbackButtons()[0]?.getAttribute("aria-pressed")).toBe("false");
    expect(feedbackButtons()[0]?.getAttribute("aria-disabled")).toBeNull();
    expect(buttonNamed("Reintentar")).toBeUndefined();
    expect(log()?.querySelectorAll(".w-error")).toHaveLength(0);
    await vi.waitFor(() => expect(announced()).toContain("No se ha podido guardar la valoración."));
  });

  it("rates a stored answer recovered after a broken stream, and clears the controls with a new conversation", async () => {
    routes["GET config"] = () => json(makeConfig({ feedbackEnabled: true }));
    routes["POST session"] = [() => session("tok_1"), () => session("tok_2")];
    const stream = controlledStream();
    routes["POST turn"] = () => stream.response();
    routes["GET history"] = () =>
      json({
        messages: [
          { role: "user", text: "Cuéntame", at: stamp(), complete: true },
          { role: "assistant", text: "Respuesta guardada", at: stamp(), complete: false, ref: REF },
        ],
        status: { state: "active" },
      });
    routes["POST feedback"] = () => json({ value: "positive" });
    await openWidget();
    await sendMessage("Cuéntame");
    stream.fail();

    await vi.waitFor(() => expect(text()).toContain("Respuesta guardada"));
    await vi.waitFor(() => expect(feedbackButtons()).toHaveLength(2));
    activate(feedbackButtons()[0] ?? null);
    await vi.waitFor(() => expect(callsTo("POST feedback")).toHaveLength(1));

    activate(newButton());
    await vi.waitFor(() => expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_2"));
    await vi.waitFor(() => expect(feedbackButtons()).toHaveLength(0));
    expect(log()?.children).toHaveLength(0);
  });

  it("ignores a failed rating that arrives after starting a new conversation", async () => {
    routes["GET config"] = () => json(makeConfig({ feedbackEnabled: true }));
    routes["POST session"] = [() => session("tok_1"), () => session("tok_2")];
    routes["POST turn"] = replyWith("Hola.", REF);
    let fail!: () => void;
    const pending = new Promise<void>((resolve) => (fail = resolve));
    let reached = false;
    routes["POST feedback"] = async () => {
      await pending;
      reached = true;
      return json({ error: { code: "internal" } }, 500);
    };
    await openWidget();
    await sendMessage("Hola");
    await vi.waitFor(() => expect(feedbackButtons()).toHaveLength(2));
    activate(feedbackButtons()[0] ?? null);
    await vi.waitFor(() => expect(callsTo("POST feedback")).toHaveLength(1));

    const heard = recordAnnouncements();
    activate(newButton());
    await vi.waitFor(() => expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_2"));
    fail();
    await vi.waitFor(() => expect(reached).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(heard.join(" ")).not.toContain("No se ha podido guardar la valoración.");
    expect(log()?.children).toHaveLength(0);
  });

  it("revokes a pending rating when a turn 401 renews the session, without opening another session, and lets the new answer be rated", async () => {
    const REF_X = "x".repeat(32);
    const REF_Y = "y".repeat(32);
    routes["GET config"] = () => json(makeConfig({ feedbackEnabled: true }));
    routes["POST session"] = [() => session("tok_X"), () => session("tok_Y"), () => session("tok_Z")];
    routes["POST turn"] = [
      replyWith("Respuesta X", REF_X),
      () => json({ error: { code: "unauthorized" } }, 401),
      replyWith("Respuesta Y", REF_Y),
    ];
    const pendingFeedback = deferred();
    routes["POST feedback"] = [pendingFeedback.route, () => json({ value: "positive" })];
    await openWidget();
    await sendMessage("Primera");
    await vi.waitFor(() => expect(feedbackButtons()).toHaveLength(2));
    const oldButtons = feedbackButtons();
    activate(oldButtons[0] ?? null);
    await vi.waitFor(() => expect(callsTo("POST feedback")).toHaveLength(1));
    await vi.waitFor(() => expect(oldButtons[0]?.getAttribute("aria-disabled")).toBe("true"));
    expect(oldButtons[0]?.getAttribute("aria-pressed")).toBe("true");

    await sendMessage("Segunda");

    await vi.waitFor(() => expect(text()).toContain("Respuesta Y"));
    expect(callsTo("POST session")).toHaveLength(2);
    expect(callsTo("POST turn").map(authOf)).toEqual(["Bearer tok_X", "Bearer tok_X", "Bearer tok_Y"]);
    expect(sessionEntry()?.token).toBe("tok_Y");
    expect(feedbackButtons()).toHaveLength(4);

    pendingFeedback.resolve(json({ error: { code: "unauthorized" } }, 401));

    const unavailable = "Esta respuesta ya no se puede valorar.";
    await vi.waitFor(() => expect(text()).toContain(unavailable));
    const groups = shadow().querySelectorAll(".w-feedback");
    expect(groups).toHaveLength(2);
    const oldGroupButtons = [...(groups[0]?.querySelectorAll("button") ?? [])];
    expect(oldGroupButtons[0]?.getAttribute("aria-pressed")).toBe("false");
    expect(oldGroupButtons[0]?.getAttribute("aria-disabled")).toBe("true");
    expect(groups[0]?.textContent).toContain(unavailable);
    expect(groups[1]?.textContent).not.toContain(unavailable);

    const newButtons = [...(groups[1]?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    expect(newButtons[0]?.getAttribute("aria-disabled")).toBeNull();
    expect(newButtons[0]?.getAttribute("aria-pressed")).toBe("false");
    activate(newButtons[0] ?? null);
    await vi.waitFor(() => expect(callsTo("POST feedback")).toHaveLength(2));
    expect(authOf(callsTo("POST feedback")[1])).toBe("Bearer tok_Y");
    expect(bodyOf(callsTo("POST feedback")[1])).toEqual({ ref: REF_Y, value: "positive" });
    await vi.waitFor(() => expect(newButtons[0]?.getAttribute("aria-pressed")).toBe("true"));
    await vi.waitFor(() => expect(newButtons[0]?.getAttribute("aria-disabled")).toBeNull());
    expect(callsTo("POST session")).toHaveLength(2);
  });

  it("shows the controls with translated labels in another widget language", async () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: "tok_old", expiresAt: "2099-01-01T00:00:00Z" }));
    routes["GET config"] = () => json(makeConfig({ language: "fr", feedbackEnabled: true }));
    routes["GET history"] = () =>
      json({ messages: [{ role: "assistant", text: "Oui.", at: stamp(), complete: true, ref: REF }], status: { state: "active" } });
    await openWidget();

    await vi.waitFor(() => expect(feedbackButtons()).toHaveLength(2));
    expect(feedbackGroup()?.getAttribute("aria-label")).toBe("Évaluer cette réponse");
    expect(feedbackButtons().map((button) => button.getAttribute("aria-label"))).toEqual(["Réponse utile", "Réponse peu utile"]);
  });
});

const proactiveConfig = (overrides: Partial<PublicConfig["proactive"]> = {}, message = "Hola, ¿necesitas ayuda?") =>
  makeConfig({ proactive: { enabled: true, trigger: "after_delay", delaySeconds: 2, ...overrides } }, { proactiveMessage: message });
const bubbleRoot = () => shadow().querySelector(".w-pro");
const bubble = () => shadow().querySelector<HTMLButtonElement>(".w-pro-open");
const dismissBubble = () => shadow().querySelector<HTMLButtonElement>(".w-pro-x");
const bubbleLive = () => shadow().querySelector<HTMLElement>(".w-pro-live");
const useProactiveTimers = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
// Starts the widget without vi.waitFor: waitFor advances fake timers, which would consume the proactive delay.
const mountWithTimers = async () => {
  useProactiveTimers();
  start(document);
  await settle();
  expect(launcher()).not.toBeNull();
};

describe("proactive bubble", () => {

  it("is off by default and after an older server sends no proactive block", async () => {
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(bubbleRoot()).toBeNull();
    expect(callsTo("POST session")).toHaveLength(0);
  });

  it.each<[string, () => PublicConfig]>([
    [
      "an older server without proactive",
      () => {
        const older = makeConfig();
        delete (older as Partial<PublicConfig>).proactive;
        (older.texts as { proactiveMessage?: string }).proactiveMessage = undefined;
        return older;
      },
    ],
    ["an unknown trigger", () => proactiveConfig({ trigger: "later" as never })],
    ["a delay over 300", () => proactiveConfig({ delaySeconds: 301 })],
    ["a fractional delay", () => proactiveConfig({ delaySeconds: 1.5 })],
    ["a blank message", () => proactiveConfig({}, "   ")],
    ["enabled as the string false", () => proactiveConfig({ enabled: "false" as never })],
    ["enabled as one", () => proactiveConfig({ enabled: 1 as never })],
  ])("treats %s as disabled", async (_, config) => {
    routes["GET config"] = () => json(config());
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(bubbleRoot()).toBeNull();
  });

  it("shows after the delay once, announces it, keeps focus and opens the chat only when clicked", async () => {
    const outside = document.createElement("button");
    document.body.append(outside);
    outside.focus();
    const writes = recordStorageWrites();
    routes["GET config"] = () => json(proactiveConfig({ delaySeconds: 2 }, "Hola, ¿te ayudo?"));
    try {
      await mountWithTimers();
      expect(bubbleRoot()).toBeNull();
      expect(bubbleLive()?.textContent).toBe("");
      await vi.advanceTimersByTimeAsync(1999);
      expect(bubbleRoot()).toBeNull();

      await vi.advanceTimersByTimeAsync(1);

      expect(bubble()?.tagName).toBe("BUTTON");
      expect(bubble()?.textContent).toBe("Hola, ¿te ayudo?");
      expect(dismissBubble()?.getAttribute("aria-label")).toBe("Descartar el mensaje");
      expect(bubbleRoot()?.querySelectorAll("button")).toHaveLength(2);
      expect(bubble()?.querySelector("button")).toBeNull();
      expect(bubbleLive()?.textContent).toBe("Hola, ¿te ayudo?");
      expect(document.activeElement).toBe(outside);
      expect(callsTo("POST session")).toHaveLength(0);
      expect(sessionStorage.length).toBe(0);
      expect(writes).toEqual([]);

      activate(bubble());

      await vi.waitFor(() => expect(bubbleRoot()).toBeNull());
      await vi.waitFor(() => expect(dialog()).not.toBeNull());
      await vi.waitFor(() => expect(callsTo("POST session")).toHaveLength(1));
      expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull();
    } finally {
      outside.remove();
    }
  });

  it("tells the page when the bubble opens the chat, as the launcher does", async () => {
    routes["GET config"] = () => json(proactiveConfig({ delaySeconds: 2 }));
    const heard = recordPageEvents();
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(2000);

    activate(bubble());

    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(names(heard)).toEqual(["ready", "opened"]);
    expect(callsTo("POST session")).toHaveLength(1);
    shadow().querySelector<HTMLButtonElement>(".w-x")?.click();
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(bubbleRoot()).toBeNull();
    expect(names(heard)).toEqual(["ready", "opened", "closed"]);
  });

  it("goes away for good when the page opens the chat before the visitor uses it", async () => {
    routes["GET config"] = () => json(proactiveConfig({ delaySeconds: 2 }));
    const heard = recordPageEvents();
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(2000);
    expect(bubbleRoot()).not.toBeNull();
    setActivation(true);

    expect(widget()?.open?.()).toBe(true);
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(bubbleRoot()).toBeNull();
    expect(widget()?.close?.()).toBe(true);
    await vi.waitFor(() => expect(dialog()).toBeNull());
    // Well past the delay again: a bubble that could come back would be showing by now.
    await vi.advanceTimersByTimeAsync(10_000);

    expect(bubbleRoot()).toBeNull();
    expect(names(heard)).toEqual(["ready", "opened", "closed"]);
    expect(callsTo("POST session")).toHaveLength(1);
  });

  it("does not reset the after_delay count when the visitor interacts with the page", async () => {
    routes["GET config"] = () => json(proactiveConfig({ delaySeconds: 2 }));
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(1000);
    document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    document.dispatchEvent(new Event("keydown", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(bubbleRoot()).not.toBeNull();
  });

  it("waits for inactivity, restarts the count on interaction and ignores pointer movement", async () => {
    routes["GET config"] = () => json(proactiveConfig({ trigger: "idle", delaySeconds: 2 }));
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(1000);
    document.dispatchEvent(new Event("pointermove", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(999);
    expect(bubbleRoot()).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(bubbleRoot()).not.toBeNull();
  });

  it("restarts the idle count after keyboard or scroll activity", async () => {
    routes["GET config"] = () => json(proactiveConfig({ trigger: "idle", delaySeconds: 2 }));
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(1500);
    document.dispatchEvent(new Event("keydown", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(1500);
    expect(bubbleRoot()).toBeNull();
    window.dispatchEvent(new Event("scroll", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(1999);
    expect(bubbleRoot()).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(bubbleRoot()).not.toBeNull();
  });

  it("does not take the scroll of an element of the page, such as a carousel, for the visitor's", async () => {
    const carousel = document.createElement("div");
    document.body.append(carousel);
    onTestFinished(() => carousel.remove());
    routes["GET config"] = () => json(proactiveConfig({ trigger: "idle", delaySeconds: 2 }));
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(1500);
    carousel.dispatchEvent(new Event("scroll"));
    await vi.advanceTimersByTimeAsync(500);
    expect(bubbleRoot()).not.toBeNull();
  });

  it("with zero seconds appears asynchronously after the launcher is mounted", async () => {
    routes["GET config"] = () => json(proactiveConfig({ delaySeconds: 0 }));
    await mountWithTimers();
    expect(launcher()).not.toBeNull();
    expect(bubbleRoot()).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(bubbleRoot()).not.toBeNull();
  });

  it("does not show while the tab is hidden and restarts the delay when it becomes visible", async () => {
    let visibility: "visible" | "hidden" = "hidden";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    try {
      routes["GET config"] = () => json(proactiveConfig({ delaySeconds: 2 }));
      useProactiveTimers();
      await mountWidget();
      await vi.advanceTimersByTimeAsync(5000);
      expect(bubbleRoot()).toBeNull();

      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(1000);
      expect(bubbleRoot()).toBeNull();

      visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(1999);
      expect(bubbleRoot()).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(bubbleRoot()).not.toBeNull();
    } finally {
      Reflect.deleteProperty(document, "visibilityState");
    }
  });

  it.each(["paused", "unavailable", "limit_reached"] as const)("does not offer a bubble when the initial status is %s", async (state) => {
    routes["GET config"] = () => json(makeConfig({ proactive: { enabled: true, trigger: "after_delay", delaySeconds: 1 }, status: { state } }));
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(5000);
    expect(bubbleRoot()).toBeNull();
  });

  it("stays dismissed in memory: no re-show, no storage, and focus returns to the launcher", async () => {
    const writes = recordStorageWrites();
    routes["GET config"] = () => json(proactiveConfig({ delaySeconds: 1 }));
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(1000);
    expect(bubbleRoot()).not.toBeNull();

    activate(dismissBubble());

    await vi.waitFor(() => expect(bubbleRoot()).toBeNull());
    expect(focused()).toBe(launcher());
    expect(bubbleLive()?.textContent).toBe("");
    expect(writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(5000);
    document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(5000);
    expect(bubbleRoot()).toBeNull();
    expect(writes).toEqual([]);
  });

  it("stays consumed after opening the chat, even if the session start fails and the panel is closed", async () => {
    routes["GET config"] = () => json(proactiveConfig({ trigger: "idle", delaySeconds: 1 }));
    routes["POST session"] = () => json({ error: { code: "rate_limited" } }, 429, { "Retry-After": "30" });
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(500);

    activate(launcher());
    await vi.waitFor(() => expect(text()).toContain("Ahora mismo no se pueden abrir más chats."));
    dialog()?.dispatchEvent(new Event("cancel", { cancelable: true }));
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();

    await vi.advanceTimersByTimeAsync(10_000);
    document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(bubbleRoot()).toBeNull();
  });

  it.each([
    ["an empty token", { token: "", expiresAt: null }],
    ["an invalid expiry date", { token: "tok_broken", expiresAt: "not-a-date" }],
  ])("ignores a stored entry with %s when deciding the bubble, without touching it", async (_, entry) => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(entry));
    const writes = recordStorageWrites();
    routes["GET config"] = () => json(proactiveConfig({ delaySeconds: 1 }));
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(1000);
    expect(bubbleRoot()).not.toBeNull();
    expect(writes).toEqual([]);
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null")).toEqual(entry);
  });

  it("does not show when a valid session is already stored, and writes nothing before opening", async () => {
    const entry = { token: "tok_saved", expiresAt: "2099-01-01T00:00:00Z", language: "es" };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(entry));
    const writes = recordStorageWrites();
    routes["GET config"] = () => json(proactiveConfig({ delaySeconds: 1 }));
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(5000);
    expect(bubbleRoot()).toBeNull();
    expect(writes).toEqual([]);
    expect(sessionStorage.getItem(SESSION_KEY)).toBe(JSON.stringify(entry));
  });

  it("leaves an expired session untouched while the bubble shows and is dismissed, and cleans it only on open", async () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token: "old", expiresAt: "2000-01-01T00:00:00Z" }));
    const writes = recordStorageWrites();
    routes["GET config"] = () => json(proactiveConfig({ delaySeconds: 1 }));
    routes["POST session"] = () => session("tok_new");
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(1000);
    expect(bubbleRoot()).not.toBeNull();
    expect(writes).toEqual([]);
    activate(dismissBubble());
    await vi.waitFor(() => expect(bubbleRoot()).toBeNull());
    expect(writes).toEqual([]);
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("old");

    activate(launcher());
    await vi.waitFor(() => expect(callsTo("POST session")).toHaveLength(1));
    await vi.waitFor(() => expect(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "{}").token).toBe("tok_new"));
    expect(writes.length).toBeGreaterThan(0);
  });

  it("clears its timer and listeners when the host is unmounted", async () => {
    routes["GET config"] = () => json(proactiveConfig({ trigger: "idle", delaySeconds: 2 }));
    await mountWithTimers();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    const documentRemove = vi.spyOn(document, "removeEventListener");
    const windowRemove = vi.spyOn(window, "removeEventListener");
    onTestFinished(() => {
      documentRemove.mockRestore();
      windowRemove.mockRestore();
    });
    const host = document.querySelector(HOST_TAG);
    host?.dispatchEvent(new Event(UNMOUNT_EVENT));
    // Flush pending microtasks without reaching the 2 s bubble.
    await vi.advanceTimersByTimeAsync(100);
    expect(vi.getTimerCount()).toBe(0);
    for (const type of ["pointerdown", "keydown", "scroll", "wheel", "touchstart"]) {
      expect(documentRemove).toHaveBeenCalledWith(type, expect.any(Function), true);
      expect(windowRemove).toHaveBeenCalledWith(type, expect.any(Function), true);
    }
    expect(documentRemove).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(vi.getTimerCount()).toBe(0);
    expect(bubbleRoot()).toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    expect(host?.shadowRoot?.childNodes).toHaveLength(0);
  });

  it("labels the dismiss button in the widget's language", async () => {
    routes["GET config"] = () => json(makeConfig({ language: "en", proactive: { enabled: true, trigger: "after_delay", delaySeconds: 0 } }, { proactiveMessage: "Need help?" }));
    await mountWithTimers();
    await vi.advanceTimersByTimeAsync(0);
    expect(dismissBubble()?.getAttribute("aria-label")).toBe("Dismiss message");
  });
});
