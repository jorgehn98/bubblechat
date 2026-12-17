export type DiffKind = "same" | "removed" | "added";

export type DiffLine = { kind: DiffKind; text: string };

export type PromptDiff = { lines: DiffLine[]; fallback: boolean };

/** A prompt split into lines; CRLF and bare CR count as line breaks; empty text has no lines. */
function linesOf(text: string): string[] {
  if (text === "") return [];
  return text.replace(/\r\n?/g, "\n").split("\n");
}

// A bounded LCS: above these limits a huge prompt falls back to one removed block and one added block instead of
// allocating a table that could block the server or the browser. Single long lines still take O(lines) cells.
const MAX_MIDDLE_LINES = 1500;
const MAX_LCS_CELLS = 1_000_000;

/**
 * Line-based diff of two system prompts for the version detail (BOT-D16). Common prefix and suffix are always equal;
 * the changed middle uses LCS when small, and a plain removed-then-added block with fallback=true when too large.
 */
export function diffPrompt(before: string, after: string): PromptDiff {
  const a = linesOf(before);
  const b = linesOf(after);
  if (before === after) return { lines: a.map((text) => ({ kind: "same", text })), fallback: false };

  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const prefix: DiffLine[] = a.slice(0, start).map((text) => ({ kind: "same", text }));
  const suffix: DiffLine[] = a.slice(endA).map((text) => ({ kind: "same", text }));
  const middleA = a.slice(start, endA);
  const middleB = b.slice(start, endB);

  if (middleA.length === 0) {
    return { lines: [...prefix, ...middleB.map((text): DiffLine => ({ kind: "added", text })), ...suffix], fallback: false };
  }
  if (middleB.length === 0) {
    return { lines: [...prefix, ...middleA.map((text): DiffLine => ({ kind: "removed", text })), ...suffix], fallback: false };
  }
  if (middleA.length > MAX_MIDDLE_LINES || middleB.length > MAX_MIDDLE_LINES || middleA.length * middleB.length > MAX_LCS_CELLS) {
    return {
      lines: [
        ...prefix,
        ...middleA.map((text): DiffLine => ({ kind: "removed", text })),
        ...middleB.map((text): DiffLine => ({ kind: "added", text })),
        ...suffix,
      ],
      fallback: true,
    };
  }

  const rows = middleA.length;
  const cols = middleB.length;
  const table: Uint32Array[] = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1));
  for (let i = rows - 1; i >= 0; i -= 1) {
    const row = table[i] as Uint32Array;
    const next = table[i + 1] as Uint32Array;
    for (let j = cols - 1; j >= 0; j -= 1) {
      row[j] = middleA[i] === middleB[j] ? (next[j + 1] as number) + 1 : Math.max(next[j] as number, row[j + 1] as number);
    }
  }
  const middle: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (middleA[i] === middleB[j]) {
      middle.push({ kind: "same", text: middleA[i] as string });
      i += 1;
      j += 1;
    } else if ((table[i + 1]?.[j] as number) >= (table[i]?.[j + 1] as number)) {
      middle.push({ kind: "removed", text: middleA[i] as string });
      i += 1;
    } else {
      middle.push({ kind: "added", text: middleB[j] as string });
      j += 1;
    }
  }
  while (i < rows) {
    middle.push({ kind: "removed", text: middleA[i] as string });
    i += 1;
  }
  while (j < cols) {
    middle.push({ kind: "added", text: middleB[j] as string });
    j += 1;
  }
  return { lines: [...prefix, ...middle, ...suffix], fallback: false };
}
