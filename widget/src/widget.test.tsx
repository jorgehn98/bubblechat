import { render } from "preact";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { PublicConfig } from "./api/types";
import { HOST_TAG, start, UNMOUNT_EVENT } from "./boot";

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
function controlledStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const state = { cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (controller = c),
    cancel: () => void (state.cancelled = true),
  });
  const encoder = new TextEncoder();
  return {
    state,
    response: () => new Response(body, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } }),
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
    expect(bodyOf(callsTo("POST turn")[1])).toEqual({ text: "Bonjour", language: "fr" });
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

  it("closes on Escape and gives the focus back to the launcher", async () => {
    await openWidget();
    await vi.waitFor(() => expect(shadow().activeElement).toBe(field()));

    field()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(shadow().activeElement).toBe(launcher());
    expect(launcher()?.getAttribute("aria-expanded")).toBe("false");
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
    expect(bodyOf(turn)).toEqual({ text: "¿Hacéis envíos?", language: "es" });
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

  it("does not take the answer to an earlier, identical message for the answer to this one", async () => {
    routes["POST turn"] = () => json({ error: { code: "internal" } }, 500);
    routes["GET history"] = () =>
      json({
        messages: [
          { role: "user", text: "Hola", at: stamp(3600), complete: true },
          { role: "assistant", text: "Hola, ¿qué tal?", at: stamp(3599), complete: true },
        ],
        status: { state: "active" },
      });
    await openWidget();

    await sendMessage("Hola");

    await vi.waitFor(() => expect(text()).toContain("No se ha podido enviar el mensaje."));
    expect(text()).not.toContain("Hola, ¿qué tal?");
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
