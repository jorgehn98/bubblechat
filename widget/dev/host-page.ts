import type { MockAppearance } from "./appearances.ts";

// Host page for the browser walkthrough. The same HTML is served on the allowed
// and the denied origin. Its CSS is deliberately hostile to check that the
// widget's Shadow DOM isolates it.

export type HostPageOptions = {
  appearanceId: string;
  lang: string;
  hostTheme: "light" | "dark";
  twice: boolean;
  /** Browser language preferences to simulate (`navigator.languages`); empty keeps the real ones. */
  browser: string[];
};

const APPEARANCE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const LANG_TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;

/** Every query value is checked against a whitelist; anything else falls back to a default. */
export function parseHostQuery(query: URLSearchParams): HostPageOptions {
  const a = query.get("a") ?? "";
  const lang = query.get("lang");
  return {
    appearanceId: APPEARANCE_ID.test(a) ? a : "demo",
    // Absent → "en"; empty → no lang attribute, so the widget falls back to navigator.language.
    lang: lang === null ? "en" : LANG_TAG.test(lang) ? lang : "",
    hostTheme: query.get("host") === "dark" ? "dark" : "light",
    twice: query.get("twice") === "1",
    browser: (query.get("browser") ?? "")
      .split(",")
      .filter((tag) => LANG_TAG.test(tag))
      .slice(0, 8),
  };
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

type Variant = { label: string; query: string };

function variants(appearances: Map<string, MockAppearance>): Variant[] {
  const perAppearance = [...appearances.values()].map((appearance) => {
    const proactive = appearance.proactive?.enabled
      ? `, proactive ${appearance.proactive.trigger} ${appearance.proactive.delaySeconds} s`
      : "";
    return {
      label: `${appearance.id}: ${appearance.state}, theme ${appearance.theme}, accent "${appearance.style.accent}", ${appearance.style.position}${proactive}`,
      query: `?a=${appearance.id}`,
    };
  });
  return [
    ...perAppearance,
    { label: "proactive after_delay 2 s in Spanish", query: "?a=proactive&lang=es" },
    { label: "proactive-idle (idle 2 s, left, dark) in English", query: "?a=proactive-idle&lang=en" },
    { label: "demo on a dark host page", query: "?a=demo&host=dark" },
    { label: "coat (theme auto) on a dark host page", query: "?a=coat&host=dark" },
    { label: "lang=es", query: "?a=demo&lang=es" },
    { label: "lang=en-GB (fits to en)", query: "?a=demo&lang=en-GB" },
    { label: "lang=fr (not offered: the browser's languages, then the default es)", query: "?a=demo&lang=fr" },
    { label: "no lang attribute (uses navigator.languages)", query: "?a=demo&lang=" },
    { label: "multi (en default; en, es, fr, de) with lang=de: German", query: "?a=multi&lang=de" },
    { label: "multi with lang=ja and a French browser: French", query: "?a=multi&lang=ja&browser=fr-FR,en" },
    { label: "multi with lang=ja and a Japanese browser: the default, English", query: "?a=multi&lang=ja&browser=ja-JP" },
    { label: "solo (only it): no language picker", query: "?a=solo" },
    { label: "dark (es, en, de) with lang=de", query: "?a=dark&lang=de" },
    { label: "persist: conversation persistence enabled (30 days)", query: "?a=persist" },
    { label: "script included twice (must mount once)", query: "?a=demo&twice=1" },
    { label: "unknown appearance (403 origin_denied)", query: "?a=missing" },
  ];
}

export function renderHostPage(
  options: HostPageOptions,
  context: {
    allowed: boolean;
    scriptUrl: string;
    allowedUrl: string;
    deniedUrl: string;
    appearances: Map<string, MockAppearance>;
  },
): string {
  const query = new URLSearchParams({ a: options.appearanceId, lang: options.lang, host: options.hostTheme });
  if (options.twice) query.set("twice", "1");
  if (options.browser.length) query.set("browser", options.browser.join(","));
  // Before the widget's script, which reads them once. The tags passed LANG_TAG, so they are safe inside a script.
  const browser = options.browser.length
    ? `<script>
      Object.defineProperty(navigator, "languages", { configurable: true, get: () => ${JSON.stringify(options.browser)} });
      Object.defineProperty(navigator, "language", { configurable: true, get: () => ${JSON.stringify(options.browser[0])} });
    </script>
    `
    : "";
  const script = `<script src="${escapeHtml(context.scriptUrl)}" data-appearance="${escapeHtml(options.appearanceId)}" async></script>`;
  const links = variants(context.appearances)
    .map((variant) => `<li><a href="${escapeHtml(variant.query)}">${escapeHtml(variant.label)}</a></li>`)
    .join("\n          ");
  const langAttribute = options.lang ? ` lang="${escapeHtml(options.lang)}"` : "";
  const background = options.hostTheme === "dark" ? "#14161a" : "#fafaf7";
  const originNote = context.allowed
    ? "This origin is <strong>allowed</strong>: the widget should work."
    : "This origin is <strong>not allowed</strong>: every API call gets 403 origin_denied, so the widget must not appear or must fail quietly.";

  return `<!doctype html>
<html${langAttribute}>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>BubbleChat widget host page</title>
    <style>
      html, body { background: ${background}; margin: 0; }
      /* Hostile rules: none of them may leak into the widget. */
      * { font-family: serif !important; color: red; line-height: 2.5 !important; letter-spacing: 0.08em; }
      button, input, textarea { all: unset; }
      div { padding: 40px; border: 3px dashed orange; }
      p { margin: 2em; text-transform: uppercase; }
      a { font-size: 22px; }
      ul, li { list-style: square; margin: 1em; }
      svg { width: 200px !important; height: 200px !important; }
      img { filter: grayscale(1) blur(2px); }
    </style>
  </head>
  <body>
    <div>
      <h1>Sample shop</h1>
      <p>${originNote}</p>
      <p>Current: appearance <code>${escapeHtml(options.appearanceId)}</code>, lang <code>${escapeHtml(options.lang || "(none)")}</code>, browser <code>${escapeHtml(options.browser.join(", ") || "(real)")}</code>, host theme <code>${options.hostTheme}</code>${options.twice ? ", script twice" : ""}.</p>
      <p>
        Same page on the <a href="${escapeHtml(`${context.allowedUrl}/?${query}`)}">allowed origin</a>
        or the <a href="${escapeHtml(`${context.deniedUrl}/?${query}`)}">denied origin</a>.
      </p>
      <div>
        <h2>Variants</h2>
        <ul>
          ${links}
        </ul>
      </div>
      <p>Chat triggers: /429, /409, /500, /fail, /401, /xss, /image. Anything else gets a sample Markdown answer.</p>
      <button type="button">A host button</button>
    </div>
    ${browser}${script}${options.twice ? `\n    ${script}` : ""}
  </body>
</html>
`;
}