// Minimal Markdown renderer for assistant messages, shared by the widget and the
// panel's transcript. Both inject its output as HTML, so it is their only HTML
// gate: the whole input is escaped first and every tag below is produced here,
// never copied from the input. It runs on every streaming chunk, so partial
// input must still yield closed tags. It imports nothing: the widget bundles it.
// Scans are linear: each lookup either advances the cursor or is cached.

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const UNESCAPES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
/**
 * Undoes escapeHtml: the five entities it writes, in one pass. Its result is raw text again:
 * only for checks (isSafeUrl) and for plain-text output (markdownText), never for HTML.
 */
export const unescapeHtml = (escaped: string): string =>
  escaped.replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => UNESCAPES[name]!);

const HTTPS = "https://";
// Longest href accepted; longer ones stay as text.
const MAX_URL = 2048;

// Nothing but a language may follow the backticks: with another backtick the line holds its own code (```x```), which is inline.
const FENCE = /^ {0,3}`{3,}[^`]*$/;
const FENCE_END = /^ {0,3}```\s*$/;
// Up to three digits: a year or a code before a dot ("2026. ") is text.
const LIST_ITEM = /^\s*(?:([-*+])|(\d{1,3})\.)\s+/;
const SPACE = /\s/;
// A table delimiter row (|---|:-:|) holds nothing else; each of its cells is checked once split.
const DELIMITER_ROW = /^[\s|:-]*$/;
const DELIMITER_CELL = /^:?-+:?$/;
// Most columns of a table; one with more stays text, as does a delimiter row that is not
// well-formed.
const MAX_COLUMNS = 20;
// Most body rows of a table. The rest of its lines go on as ordinary text after it, so one
// answer cannot make the transcript or the widget build thousands of rows.
const MAX_ROWS = 200;
const WORD = /[\p{L}\p{N}]/u;
// A URL written without link syntax: up to a space, a quote, an angle bracket, a backtick or a backslash, in escaped text,
// or to the "](" of a link it is the text of. An apostrophe inside a word is part of it, and then it is refused whole
// (isSafeUrl) rather than linked to the half before it.
// Bounded just over MAX_URL, so a longer run is refused without being read whole at every "https://" inside it.
const BARE_URL = /https:\/\/(?:&amp;|&#39;(?=[\p{L}\p{N}])|(?!\]\()[^\s&`\\]){1,2048}/uy;
// What ends a sentence, or the markup around a URL, rather than the URL.
const SENTENCE_END = ".,;:!?*_~…»“”’";
// Most characters shown of what follows the host of a bare URL; the host is always whole, as it says where the link goes.
const SHOWN_PATH = 24;
const EMPHASIS = ["", "<em>", "<strong>", "<em><strong>"];
const EMPHASIS_END = ["", "</em>", "</strong>", "</strong></em>"];

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
const isWord = (c: string | undefined): boolean => c !== undefined && WORD.test(c);

/** Interface texts the renderer cannot know, as it has no language. Without them the markup adds nothing. */
export type RenderLabels = {
  /** Names the box a table scrolls in, which then takes the keyboard focus so it can be scrolled. */
  table?: string;
  /** Read after a link's text, hidden by the page's `sr-only` class: the link opens in a new tab. */
  newTab?: string;
};

/**
 * Which images load. Without it, or from any other host, an image is a link to it: loading one tells its server the
 * reader's address, so only the hosts the admin listed do.
 */
export type RenderImages = {
  /** Exact hosts, lowercase and without a port, as `URL.host` gives them. */
  hosts: readonly string[];
  /**
   * The text is still arriving: an image is a box of its size with its description. The markup is replaced at every
   * chunk, and an image that had not finished loading would be requested again each time.
   */
  pending?: boolean;
};

/** The labels as markup (attributes of a table's box and the tail of a link) and the images that load. */
type Extras = { table: string; link: string; images?: RenderImages };

export function renderMarkdown(text: string, labels: RenderLabels = {}, images?: RenderImages): string {
  const extras: Extras = {
    table: labels.table ? ` tabindex="0" role="region" aria-label="${escapeHtml(labels.table)}"` : "",
    link: labels.newTab ? `<span class="sr-only"> ${escapeHtml(labels.newTab)}</span>` : "",
    images,
  };
  const lines = escapeHtml(text).split(/\r\n?|\n/);
  let out = "";
  let open = ""; // "p", "ul", "ol" or "" when no block is open
  let number = 0; // the number the last item of the open list shows
  let marker = ""; // what was written before its text, indentation included
  const close = (): void => {
    if (open) out += open === "p" ? "</p>" : `</li></${open}>`;
    open = "";
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i++]!;
    if (FENCE.test(line)) {
      close();
      const body: string[] = [];
      // An unclosed fence (mid-stream) runs to the end of the text.
      while (i < lines.length && !FENCE_END.test(lines[i]!)) body.push(lines[i++]!);
      i++;
      out += `<pre><code>${body.join("\n")}</code></pre>`;
      continue;
    }
    if (!line.trim()) {
      // Models often write loose lists ("1. a", blank, "2. b"); keep them as one
      // list so numbering does not restart.
      let next = i;
      while (next < lines.length && !lines[next]!.trim()) next++;
      if (open === "p" || next === lines.length || listKind(lines[next]!) !== open) close();
      i = next;
      continue;
    }
    const item = LIST_ITEM.exec(line);
    // An indented line under a list item belongs to that item: a table there stays inside it, so the
    // list (and its numbering) goes on after it. It still needs a valid delimiter row.
    const nested = open !== "" && open !== "p" && SPACE.test(line[0]!);
    const table = item ? null : readTable(lines, i - 1, extras);
    if (item) {
      const kind = item[1] ? "ul" : "ol";
      const written = Number(item[2] ?? 1);
      let value = "";
      if (open === kind) {
        out += "</li>";
        number++;
        // An item shows the number written before it, except in a list with the same "1." before every item: that one counts.
        if (item[2] && written !== number && (written > 1 || item[0] !== marker)) {
          number = written;
          value = ` value="${number}"`;
        }
      } else {
        close();
        number = written;
        out += number === 1 ? `<${kind}>` : `<ol start="${number}">`;
        open = kind;
      }
      marker = item[0];
      out += `<li${value}>${renderInline(line.slice(marker.length), extras)}`;
    } else if (table) {
      if (!nested) close();
      out += table.html;
      i = table.end;
    } else if (open === "p" || (open && SPACE.test(line[0]!))) {
      // Paragraph line, or indented continuation of the current list item.
      out += `<br>${renderInline(open === "p" ? line : line.trim(), extras)}`;
    } else {
      close();
      out += `<p>${renderInline(line, extras)}`;
      open = "p";
    }
  }
  close();
  return out;
}

/**
 * GFM table at `lines[at]`: a header row, a delimiter row with the same number of cells, then
 * body rows while each line has a pipe (a blank line, a fence or a list item ends it), up to MAX_ROWS. `end` is the
 * first line after it. Null when the lines are not a table, so a header whose delimiter has not
 * streamed in yet shows as a paragraph until it does. Body rows are padded or cut to the header's
 * width, a row that is only a pipe is skipped, and a column's alignment is `data-align`
 * (center or right; left is the default), never an inline style.
 */
function readTable(lines: string[], at: number, extras: Extras): { html: string; end: number } | null {
  const header = lines[at]!;
  const delimiter = lines[at + 1];
  if (delimiter === undefined || !header.includes("|") || !delimiter.includes("|") || !delimiter.includes("-")) return null;
  if (!DELIMITER_ROW.test(delimiter)) return null;
  const heads = splitRow(header);
  const marks = splitRow(delimiter);
  const width = heads.length;
  if (!width || width > MAX_COLUMNS || marks.length !== width || !marks.every((mark) => DELIMITER_CELL.test(mark))) return null;
  const align = marks.map((mark) => {
    const right = mark.endsWith(":");
    return right ? (mark.startsWith(":") ? ' data-align="center"' : ' data-align="right"') : "";
  });
  const row = (cells: string[], tag: "th" | "td"): string =>
    "<tr>" + align.map((a, column) => `<${tag}${a}>${renderInline(cells[column] ?? "", extras)}</${tag}>`).join("") + "</tr>";

  let end = at + 2;
  let body = "";
  while (end < lines.length && end - at - 2 < MAX_ROWS) {
    const line = lines[end]!;
    if (!line.includes("|") || FENCE.test(line) || LIST_ITEM.test(line)) break;
    const cells = splitRow(line);
    if (cells.length) body += row(cells, "td");
    end++;
  }
  const html = `<div class="md-table"${extras.table}><table><thead>${row(heads, "th")}</thead>${body && `<tbody>${body}</tbody>`}</table></div>`;
  return { html, end };
}

// Cells of one table row, trimmed: the outer pipes are optional and "\|" is a literal pipe. As in
// GFM, a pipe inside a code span still splits the cell unless it is escaped.
function splitRow(line: string): string[] {
  const row = line.trim();
  const cells: string[] = [];
  let cell = "";
  let start = row[0] === "|" ? 1 : 0;
  for (let i = start; i < row.length; i++) {
    if (row[i] === "\\" && row[i + 1] === "|") {
      cell += row.slice(start, i) + "|";
      start = ++i + 1;
    } else if (row[i] === "|") {
      cells.push((cell + row.slice(start, i)).trim());
      cell = "";
      start = i + 1;
    }
  }
  // A closing pipe leaves nothing after it: that is not one more cell.
  if (cell || start < row.length) cells.push((cell + row.slice(start)).trim());
  return cells;
}

function listKind(line: string): string {
  const item = LIST_ITEM.exec(line);
  return item ? (item[1] ? "ul" : "ol") : "";
}

// Returns indexOf(find, from), reusing the last answer while it is still valid
// so runs like "[[[[" do not rescan the rest of the line for every bracket.
function finder(text: string, find: string): (from: number) => number {
  let lo = Infinity;
  let at = -1;
  return (from) => {
    if (from < lo || (at >= 0 && from > at)) {
      lo = from;
      at = text.indexOf(find, from);
    }
    return at;
  };
}

function isSafeUrl(escaped: string): boolean {
  if (escaped.length > MAX_URL || !escaped.startsWith(HTTPS)) return false;
  const url = unescapeHtml(escaped);
  if (!url.startsWith(HTTPS) || /[\s\p{Cc}"'<>`\\]/u.test(url)) return false;
  try {
    // Credentials disguise the host: https://bank.example@evil.co goes to evil.co.
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

/** The bare URL at `at` without the punctuation after it, or "" if there is none that can be a link. Escaped, as the text. */
function bareUrl(s: string, at: number, to: number): string {
  BARE_URL.lastIndex = at;
  const url = BARE_URL.exec(s)?.[0].slice(0, to - at) ?? "";
  if (url.length > MAX_URL) return "";
  // A closing bracket is the URL's only with its pair inside it: "(see https://a.com/b(1))".
  const unpaired = (open: string, close: string) => url.split(close).length - url.split(open).length;
  let round = unpaired("(", ")");
  let square = unpaired("[", "]");
  let end = url.length;
  for (;;) {
    const last = url[end - 1];
    if (last === ")" && round-- > 0) end--;
    else if (last === "]" && square-- > 0) end--;
    else if (url.endsWith("&amp;", end)) end -= 5;
    else if (last && SENTENCE_END.includes(last)) end--;
    else break;
  }
  const trimmed = url.slice(0, end);
  return isSafeUrl(trimmed) ? trimmed : "";
}

/** How a bare URL reads: its host and the start of the rest, without the scheme. Escaped. */
function shownUrl(escaped: string): string {
  const url = unescapeHtml(escaped);
  const rest = [...url.slice(HTTPS.length).replace(/^[^/?#]*\/?$|^[^/?#]*/, "")];
  return escapeHtml(new URL(url).host + rest.slice(0, SHOWN_PATH).join("") + (rest.length > SHOWN_PATH ? "…" : ""));
}

// `s` is one already-escaped line; inline markup never spans lines.
function renderInline(s: string, extras: Extras): string {
  const nextTick = finder(s, "`");
  const nextFence = finder(s, "```");
  const nextOpen = finder(s, "[");
  const nextClose = finder(s, "]");
  const nextParen = finder(s, ")");

  // Closing run for an emphasis opener of `n` chars at `i`, or -1. Only the first
  // run of the same length is a candidate, which keeps the scan linear.
  const emphasisEnd = (c: string, n: number, i: number, to: number): number => {
    const after = s[i + n];
    if (n > 3 || i + n >= to || SPACE.test(after!) || (c === "_" && isWord(s[i - 1]))) return -1;
    let j = i + n;
    while (j < to) {
      const k = s.indexOf(c, j);
      if (k < 0 || k >= to) return -1;
      let m = 1;
      while (k + m < to && s[k + m] === c) m++;
      // Underscores inside a word (snake_case) are text, not delimiters.
      if (m === n && !(c === "_" && isWord(s[k - 1]) && isWord(s[k + m]))) {
        return SPACE.test(s[k - 1]!) || (c === "_" && isWord(s[k + m])) ? -1 : k;
      }
      j = k + m;
    }
    return -1;
  };

  // The `](href)` of the "[" at `i`: where its text ends, the href and where the text goes on. Null unless it is
  // closed and the href is safe. A "[" inside the text means a nested link: only the innermost counts. The
  // constant-time checks come before copying the href, so a line of failed "[x](" attempts before one distant ")"
  // stays linear.
  const targetAt = (i: number, to: number): { end: number; href: string; next: number } | null => {
    const end = nextClose(i + 1);
    if (end < 0 || end >= to || s[end + 1] !== "(") return null;
    const inner = nextOpen(i + 1);
    const paren = nextParen(end + 2);
    if ((inner >= 0 && inner < end) || paren < 0 || paren >= to || paren - (end + 2) > MAX_URL || !s.startsWith(HTTPS, end + 2)) return null;
    const href = s.slice(end + 2, paren);
    return isSafeUrl(href) ? { end, href, next: paren + 1 } : null;
  };

  const span = (from: number, to: number, links: boolean): string => {
    let out = "";
    let i = from;
    while (i < to) {
      const c = s[i]!;
      if (c === "`") {
        const ticks = s.startsWith("```", i) ? 3 : 1;
        const end = (ticks === 3 ? nextFence : nextTick)(i + ticks);
        if (end > i + ticks && end + ticks <= to) {
          out += `<code>${s.slice(i + ticks, end)}</code>`;
          i = end + ticks;
          continue;
        }
      } else if (c === "!" && links && s[i + 1] === "[") {
        const image = targetAt(i + 1, to);
        if (image) {
          const { host } = new URL(unescapeHtml(image.href));
          const alt = s.slice(i + 2, image.end);
          if (!extras.images?.hosts.includes(host)) {
            // Not to be loaded: a link to it, named by its description or else by its host.
            out += `<a href="${image.href}" rel="noopener noreferrer" target="_blank">${alt ? span(i + 2, image.end, false) : escapeHtml(host)}${extras.link}</a>`;
          } else if (extras.images.pending) out += `<span class="md-img">${alt}</span>`;
          else out += `<img class="md-img" loading="lazy" referrerpolicy="no-referrer" src="${image.href}" alt="${alt}">`;
          i = image.next;
          continue;
        }
      } else if (c === "[" && links) {
        const link = targetAt(i, to);
        if (link && link.end > i + 1) {
          out += `<a href="${link.href}" rel="noopener noreferrer" target="_blank">${span(i + 1, link.end, false)}${extras.link}</a>`;
          i = link.next;
          continue;
        }
      } else if (c === "h" && links && s.startsWith(HTTPS, i) && !isWord(s[i - 1]) && !s.startsWith("](", i - 2)) {
        // Not after "](": that is a link that is still arriving, or one that was refused.
        const url = bareUrl(s, i, to);
        if (url) {
          out += `<a href="${url}" rel="noopener noreferrer" target="_blank">${shownUrl(url)}${extras.link}</a>`;
          i += url.length;
          continue;
        }
      } else if (c === "*" || c === "_") {
        let n = 1;
        while (i + n < to && s[i + n] === c) n++;
        const end = emphasisEnd(c, n, i, to);
        if (end > 0) {
          out += EMPHASIS[n] + span(i + n, end, links) + EMPHASIS_END[n];
          i = end + n;
        } else {
          out += s.slice(i, i + n);
          i += n;
        }
        continue;
      }
      out += c;
      i++;
    }
    return out;
  };

  return span(0, s.length, true);
}