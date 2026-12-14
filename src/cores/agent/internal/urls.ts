// Repairs the URLs a model miscopied (AGT-D19). Models now and then write the host of the brand they speak for instead
// of the one a tool returned, or translate a parameter's name (`IdArticolo` for `IdArticulo`); no prompt rule stops it.

const HTTPS = "https://";
/** The longest URL held back or learned, as the widget's renderer. */
const MAX_URL = 2048;
/** Digits a URL must have in what names its item: fewer, and two pages of different sites could pass for the same one. */
const MIN_DIGITS = 3;
/** The longest host or parameter name compared, and the most known URLs of one item: more than that tells nothing apart. */
const MAX_PART = 100;
const MAX_SAME_ITEM = 8;

const STOPS = /[\s"'<>`\\|]/;
/** What ends a sentence, or the Markdown around a URL, rather than the URL. */
const SENTENCE_END = ".,;:!?*_~…»“”’";

/**
 * Where the URL at `start` ends: before a space, a quote, a pipe or a bracket that it did not open. Undefined when the
 * text runs out first, so more of it may still come.
 */
function urlEnd(text: string, start: number): number | undefined {
  let round = 0;
  let square = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i]!;
    if (STOPS.test(c)) return i;
    if (c === "(") round++;
    else if (c === "[") square++;
    else if (c === ")" && round-- === 0) return i;
    else if (c === "]" && square-- === 0) return i;
  }
  return undefined;
}

/** Without the punctuation that follows it. */
function trimUrl(url: string): string {
  let end = url.length;
  while (end > 0 && SENTENCE_END.includes(url[end - 1]!)) end--;
  return url.slice(0, end);
}

interface Parts {
  /** What names the thing: the whole path, the parameter values and the fragment. Never repaired. */
  item: string;
  host: string;
  names: string[];
  /** The URL without what varies from one item to another: host, folders and parameter names. */
  shape: string;
}

/** Null for what is never touched: not a URL, or one with credentials. */
function partsOf(value: string): Parts | null {
  const url = URL.parse(value);
  if (url === null || url.username !== "" || url.password !== "") return null;
  const params = [...url.searchParams];
  const names = params.map(([name]) => name);
  return {
    item: JSON.stringify([url.pathname, url.hash, ...params.map(([, content]) => content)]),
    host: url.host,
    names,
    shape: JSON.stringify([url.host, url.pathname.slice(0, url.pathname.lastIndexOf("/")), ...names]),
  };
}

/** Enough digits to tell an item; the ones of an escaped letter ("%C3%A1") are not its own. */
const hasNumber = (item: string): boolean => (item.replaceAll(/%[0-9A-F]{2}/gi, "").match(/\d/g)?.length ?? 0) >= MIN_DIGITS;

/** Whether two hosts or names are the same one miscopied: up to a third of the letters added, removed or changed. */
function similar(a: string, b: string): boolean {
  const max = Math.floor(Math.max(a.length, b.length) / 3);
  if (a.length > MAX_PART || b.length > MAX_PART || Math.abs(a.length - b.length) > max) return false;
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length]! <= max;
}

/** The same item with one thing miscopied: the host, or the name of one parameter. */
function miscopied(written: Parts, right: Parts): boolean {
  if (written.host !== right.host) return written.names.join("&") === right.names.join("&") && similar(written.host, right.host);
  const changed = written.names.flatMap((name, index) => (name === right.names[index] ? [] : [index]));
  return changed.length === 1 && similar(written.names[changed[0]!]!, right.names[changed[0]!] ?? "");
}

export interface UrlRepair {
  /**
   * Takes the `https:` URLs of a text, or of a tool's result, as right. `written` says the model wrote it, in an earlier
   * answer: its URLs are taken, but not as an example of how others are made, since one could be a miscopied one.
   */
  learn(source: unknown, written?: boolean): void;
  /** A whole text with its miscopied URLs repaired. */
  repair(text: string): string;
  /** The same for a text that arrives in chunks: it passes as it comes, and only a URL waits until it ends. */
  stream(source: ReadableStream<string>): ReadableStream<string>;
  /** How many different URLs were repaired so far, by what was wrong in them. */
  repairs(): { host: number; parameter: number };
}

/**
 * Repairs a URL only when nothing learned explains it as written and exactly one learned URL names the same item and
 * differs in its host or in one parameter's name, by a few letters. In any other case it is left as written: it may be
 * right and simply unknown here.
 */
export function createUrlRepair(): UrlRepair {
  const known = new Set<string>();
  const shapes = new Set<string>();
  const byItem = new Map<string, { url: string; parts: Parts }[]>();
  // Each URL is decided once per turn, so what is stored is what was sent, whatever was learned in between.
  const decided = new Map<string, string>();
  const repairs = { host: 0, parameter: 0 };

  const add = (url: string, written: boolean) => {
    // Known from an earlier answer only, it may still teach its shape now.
    if (url.length > MAX_URL || (written && known.has(url))) return;
    const parts = partsOf(url);
    if (parts !== null && !written) shapes.add(parts.shape);
    if (known.has(url)) return;
    known.add(url);
    if (parts === null || !hasNumber(parts.item)) return;
    const same = byItem.get(parts.item);
    if (same === undefined) byItem.set(parts.item, [{ url, parts }]);
    else if (same.length <= MAX_SAME_ITEM) same.push({ url, parts });
  };

  const decide = (url: string): string => {
    if (known.has(url)) return url;
    const parts = partsOf(url);
    // A URL of a known shape was made from a template, such as the ones of a bot's prompt, not copied.
    if (parts === null || shapes.has(parts.shape)) return url;
    const same = byItem.get(parts.item) ?? [];
    if (same.length > MAX_SAME_ITEM) return url;
    const near = same.filter((other) => miscopied(parts, other.parts));
    if (near.length !== 1) return url;
    const [right] = near;
    repairs[right!.parts.host === parts.host ? "parameter" : "host"] += 1;
    // The URL may be going inside a Markdown link, which a parenthesis would end.
    return right!.url.replaceAll("(", "%28").replaceAll(")", "%29");
  };

  const repaired = (url: string): string => {
    let result = decided.get(url);
    if (result === undefined) decided.set(url, (result = decide(url)));
    return result;
  };

  /** Takes from `text` all that can go out, repaired, and gives back what has to wait for more. */
  const advance = (text: string, last: boolean): { out: string; held: string } => {
    let out = "";
    let from = 0;
    for (;;) {
      const at = text.indexOf(HTTPS, from);
      if (at < 0) {
        // The text may stop in the middle of "https://".
        let held = last ? 0 : Math.min(HTTPS.length - 1, text.length - from);
        while (held > 0 && !HTTPS.startsWith(text.slice(text.length - held))) held--;
        return { out: out + text.slice(from, text.length - held), held: text.slice(text.length - held) };
      }
      const end = urlEnd(text, at);
      if (end === undefined && !last && text.length - at <= MAX_URL) return { out: out + text.slice(from, at), held: text.slice(at) };
      const written = trimUrl(text.slice(at, end));
      out += text.slice(from, at) + (written.length > MAX_URL ? written : repaired(written));
      from = at + written.length;
    }
  };

  return {
    learn(source, written = false) {
      // Tools also return URLs inside escaped HTML or JSON text, and in lists joined by commas.
      const text = (typeof source === "string" ? source : (JSON.stringify(source) ?? ""))
        .replaceAll(/\\{1,4}\//g, "/")
        .replaceAll(/\\{1,4}u0026|&amp;/gi, "&")
        .replaceAll(`,${HTTPS}`, ` ${HTTPS}`);
      for (let at = text.indexOf(HTTPS); at >= 0; ) {
        const url = trimUrl(text.slice(at, urlEnd(text, at)));
        add(url, written);
        at = text.indexOf(HTTPS, at + Math.max(url.length, HTTPS.length));
      }
    },
    repair: (text) => advance(text, true).out,
    repairs: () => ({ ...repairs }),
    stream(source) {
      const reader = source.getReader();
      let held = "";
      return new ReadableStream<string>(
        {
          async pull(controller) {
            for (;;) {
              const { done, value } = await reader.read();
              const next = advance(held + (value ?? ""), done);
              held = next.held;
              if (next.out !== "") controller.enqueue(next.out);
              if (done) return controller.close();
              if (next.out !== "") return;
            }
          },
          cancel: (reason) => reader.cancel(reason),
        },
        // Pull only on demand, like the model stream behind it.
        { highWaterMark: 0 },
      );
    },
  };
}