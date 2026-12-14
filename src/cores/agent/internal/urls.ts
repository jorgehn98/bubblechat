// Repairs the URLs a model miscopied (AGT-D19). Models now and then write the host of the brand they speak for instead
// of the one a tool returned, or translate a parameter's name (`IdArticolo` for `IdArticulo`); no prompt rule stops it.

const HTTPS = "https://";
/** The longest URL held back or learned, as the widget's renderer. */
const MAX_URL = 2048;
/** Digits a URL must have where it names its item: fewer, and two pages of different sites could pass for the same one. */
const MIN_DIGITS = 3;
/** Most letters that may differ in the host, the folders and the parameter names together. */
const MAX_EDITS = 6;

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

/**
 * The two halves of a URL: `item` is what names the thing (the file name and the parameter values), which is never
 * repaired, and `frame` is the rest (host, folders and parameter names). Null when it cannot be repaired at all.
 */
function split(value: string): { item: string; frame: string } | null {
  const url = URL.parse(value);
  if (url === null || url.username !== "" || url.password !== "") return null;
  const folders = url.pathname.split("/");
  const params = [...url.searchParams];
  const item = JSON.stringify([folders.pop(), url.hash, ...params.map(([, content]) => content)]);
  // The digits of an escaped letter ("%C3%A1") are not the item's.
  if ((item.replaceAll(/%[0-9A-F]{2}/gi, "").match(/\d/g)?.length ?? 0) < MIN_DIGITS) return null;
  return { item, frame: [url.host, ...folders, ...params.map(([name]) => name)].join("/") };
}

/** Whether `a` becomes `b` with at most `max` letters added, removed or changed. */
function within(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    if (Math.min(...next) > max) return false;
    row = next;
  }
  return row[b.length]! <= max;
}

export interface UrlRepair {
  /** Takes the `https:` URLs of a text, or of a tool's result, as right. */
  learn(source: unknown): void;
  /** A whole text with its miscopied URLs repaired. */
  repair(text: string): string;
  /** The same for a text that arrives in chunks: it passes as it comes, and only a URL waits until it ends. */
  stream(source: ReadableStream<string>): ReadableStream<string>;
}

/**
 * Repairs a URL only when it is not one of those learned and exactly one of them names the same item and differs in a
 * few letters of the rest. In any other case it is left as written: it may be right and simply unknown here.
 */
export function createUrlRepair(): UrlRepair {
  const known = new Set<string>();
  const byItem = new Map<string, { url: string; frame: string }[]>();

  const add = (url: string) => {
    if (url.length > MAX_URL || known.has(url)) return;
    known.add(url);
    const parts = split(url);
    if (parts === null) return;
    const same = byItem.get(parts.item);
    if (same) same.push({ url, frame: parts.frame });
    else byItem.set(parts.item, [{ url, frame: parts.frame }]);
  };

  const repaired = (url: string): string => {
    if (known.has(url)) return url;
    const parts = split(url);
    const near = parts && byItem.get(parts.item)?.filter(({ frame }) => within(parts.frame, frame, MAX_EDITS));
    // The URL may be going inside a Markdown link, which a parenthesis would end.
    return near?.length === 1 ? near[0]!.url.replaceAll("(", "%28").replaceAll(")", "%29") : url;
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
    learn(source) {
      const text = typeof source === "string" ? source : (JSON.stringify(source) ?? "");
      for (let at = text.indexOf(HTTPS); at >= 0; ) {
        const url = trimUrl(text.slice(at, urlEnd(text, at)));
        add(url);
        at = text.indexOf(HTTPS, at + Math.max(url.length, HTTPS.length));
      }
    },
    repair: (text) => advance(text, true).out,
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