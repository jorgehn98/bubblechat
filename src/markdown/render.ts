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

const FENCE = /^ {0,3}```/;
const FENCE_END = /^ {0,3}```\s*$/;
const LIST_ITEM = /^\s*(?:([-*+])|\d{1,9}\.)\s+/;
const SPACE = /\s/;
const WORD = /[\p{L}\p{N}]/u;
const EMPHASIS = ["", "<em>", "<strong>", "<em><strong>"];
const EMPHASIS_END = ["", "</em>", "</strong>", "</strong></em>"];

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
const isWord = (c: string | undefined): boolean => c !== undefined && WORD.test(c);

export function renderMarkdown(text: string): string {
  const lines = escapeHtml(text).split(/\r\n?|\n/);
  let out = "";
  let open = ""; // "p", "ul", "ol" or "" when no block is open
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
    if (item) {
      const kind = item[1] ? "ul" : "ol";
      if (open === kind) out += "</li>";
      else {
        close();
        out += `<${kind}>`;
        open = kind;
      }
      out += `<li>${renderInline(line.slice(item[0].length))}`;
    } else if (open === "p" || (open && SPACE.test(line[0]!))) {
      // Paragraph line, or indented continuation of the current list item.
      out += `<br>${renderInline(open === "p" ? line : line.trim())}`;
    } else {
      close();
      out += `<p>${renderInline(line)}`;
      open = "p";
    }
  }
  close();
  return out;
}

function listKind(line: string): string {
  const item = LIST_ITEM.exec(line);
  return item ? (item[1] ? "ul" : "ol") : "";
}

// Returns indexOf(char, from), reusing the last answer while it is still valid
// so runs like "[[[[" do not rescan the rest of the line for every bracket.
function finder(text: string, char: string): (from: number) => number {
  let lo = Infinity;
  let at = -1;
  return (from) => {
    if (from < lo || (at >= 0 && from > at)) {
      lo = from;
      at = text.indexOf(char, from);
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

// `s` is one already-escaped line; inline markup never spans lines.
function renderInline(s: string): string {
  const nextTick = finder(s, "`");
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

  const span = (from: number, to: number, links: boolean): string => {
    let out = "";
    let i = from;
    while (i < to) {
      const c = s[i]!;
      if (c === "`") {
        const end = nextTick(i + 1);
        if (end > i + 1 && end < to) {
          out += `<code>${s.slice(i + 1, end)}</code>`;
          i = end + 1;
          continue;
        }
      } else if (c === "[" && links) {
        const end = nextClose(i + 1);
        if (end > i + 1 && end < to && s[end + 1] === "(") {
          const inner = nextOpen(i + 1);
          const paren = nextParen(end + 2);
          // A "[" inside the text means a nested link: only the innermost counts. The
          // constant-time checks come before copying the href, so a line of failed
          // "[x](" attempts before one distant ")" stays linear.
          if (
            (inner < 0 || inner > end) &&
            paren > 0 &&
            paren < to &&
            paren - (end + 2) <= MAX_URL &&
            s.startsWith(HTTPS, end + 2)
          ) {
            const href = s.slice(end + 2, paren);
            if (isSafeUrl(href)) {
              out += `<a href="${href}" rel="noopener noreferrer" target="_blank">${span(i + 1, end, false)}</a>`;
              i = paren + 1;
              continue;
            }
          }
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