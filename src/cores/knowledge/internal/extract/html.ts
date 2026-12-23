// Leaf module (the extraction child runs it with plain node): no imports.

export interface HtmlWalk {
  markdown: string;
  tables: number;
  images: number;
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Decodes the entities mammoth emits (named and numeric); anything else stays as written. */
export function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,6}));/g, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return NAMED_ENTITIES[name] ?? whole;
    const code = decimal !== undefined ? Number.parseInt(decimal, 10) : Number.parseInt(hex ?? "", 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "\uFFFD";
  });
}

// A tag (attribute values may hold ">" inside quotes) or a run of text.
const TOKEN = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|<!--[\s\S]*?-->|([^<]+|<)/g;

const HEADING = /^h([1-6])$/;
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * Turns the HTML mammoth produces into Markdown text: h1-h6 become headings, paragraphs stay paragraphs,
 * list items become "- " lines (two spaces per nesting level) and table rows become lines with their
 * cells joined by " | ". Everything else (bold, links, images) is dropped and only its text kept.
 */
export function walkHtml(html: string): HtmlWalk {
  const lines: string[] = [];
  let tables = 0;
  let images = 0;
  let listDepth = 0;
  let tableDepth = 0;
  let row: string[] | null = null;
  let cell: string[] | null = null;
  // The text of the block being read: a heading, a paragraph, a list item or a bare run of text.
  let block: { kind: "heading" | "paragraph" | "item"; level: number; parts: string[] } | null = null;

  const gap = () => {
    if (lines.length > 0 && lines.at(-1) !== "") lines.push("");
  };
  const closeBlock = () => {
    if (!block) return;
    const { kind, level, parts } = block;
    block = null;
    const raw = parts.join("");
    if (cell && tableDepth > 0) {
      const text = oneLine(raw);
      if (text) cell.push(text);
      return;
    }
    if (kind === "heading") {
      const text = oneLine(raw);
      if (text) {
        gap();
        lines.push(`${"#".repeat(level)} ${text}`, "");
      }
    } else if (kind === "item") {
      const text = oneLine(raw);
      if (text) lines.push(`${"  ".repeat(Math.max(0, listDepth - 1))}- ${text}`);
    } else {
      const text = raw
        .split("\n")
        .map((line) => line.replace(/[ \t]+/g, " ").trim())
        .join("\n")
        .trim();
      if (text) {
        gap();
        lines.push(text, "");
      }
    }
  };
  const open = (kind: NonNullable<typeof block>["kind"], level = 0) => {
    closeBlock();
    block = { kind, level, parts: [] };
  };
  const closeCell = () => {
    closeBlock();
    // A nested table ended the row: the cells that follow it start a new one.
    if (cell) (row ??= []).push(cell.join(" "));
    cell = null;
  };
  const closeRow = () => {
    closeCell();
    if (row && row.some((c) => c !== "")) lines.push(row.join(" | "));
    row = null;
  };

  for (const match of html.matchAll(TOKEN)) {
    const [, closing, rawName, , text] = match;
    if (text !== undefined) {
      if (!block) block = { kind: "paragraph", level: 0, parts: [] };
      block.parts.push(decodeEntities(text));
      continue;
    }
    if (rawName === undefined) continue; // a comment
    const name = rawName.toLowerCase();
    const isClose = closing === "/";
    const heading = HEADING.exec(name);
    if (heading) {
      if (isClose) closeBlock();
      else open("heading", Number(heading[1]));
    } else if (name === "p") {
      // A paragraph inside a list item continues the item instead of ending it.
      const inItem = block?.kind === "item";
      if (inItem) block?.parts.push(" ");
      else if (isClose) closeBlock();
      else open("paragraph");
    } else if (name === "li") {
      if (isClose) closeBlock();
      else open("item");
    } else if (name === "ul" || name === "ol") {
      closeBlock();
      if (isClose) {
        listDepth = Math.max(0, listDepth - 1);
        if (listDepth === 0) gap();
      } else {
        if (listDepth === 0) gap();
        listDepth += 1;
      }
    } else if (name === "table") {
      if (isClose) {
        closeRow();
        tableDepth = Math.max(0, tableDepth - 1);
        if (tableDepth === 0) gap();
      } else {
        closeBlock();
        if (tableDepth === 0) {
          tables += 1;
          gap();
        }
        tableDepth += 1;
      }
    } else if (name === "tr") {
      if (isClose) closeRow();
      else {
        closeRow();
        row = [];
      }
    } else if (name === "td" || name === "th") {
      if (isClose) closeCell();
      else {
        closeCell();
        cell = [];
      }
    } else if (name === "br") {
      if (block) block.parts.push("\n");
    } else if (name === "img" && !isClose) {
      images += 1;
    }
  }
  closeRow();
  closeBlock();
  while (lines.at(-1) === "") lines.pop();
  return { markdown: lines.join("\n"), tables, images };
}
