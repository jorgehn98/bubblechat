export const CHUNK_TARGET = 1_200;
export const CHUNK_MAX = 2_000;
export const CHUNK_OVERLAP = 150;
/** A paragraph up to this long stays whole, so the overlap prefix still fits in CHUNK_MAX. */
const UNIT_MAX = CHUNK_MAX - CHUNK_OVERLAP;

export interface Chunk {
  position: number;
  /** Headings the chunk sits under, outermost first. */
  headingPath: string[];
  /** The page where the chunk's own text starts (PDF only). */
  page: number | null;
  content: string;
}

export interface ChunkOptions {
  /** Offset in the text where each page starts; null for a document without pages. */
  pageStarts: readonly number[] | null;
  /** Read "#" lines as headings. False for a PDF, whose text has none. */
  markdown: boolean;
}

interface Span {
  start: number;
  end: number;
  /** Where the chunk's own text begins, after the overlap it repeats from the chunk before. */
  core?: number;
}

interface Section extends Span {
  headingPath: string[];
  /** Where its heading line starts; `start`, the text to chunk, is normally the line after it. */
  headingStart: number;
  /** Whether its heading has a title: the text before the first heading has none, nor has a heading of hashes only. */
  titled: boolean;
}

// Linear: nothing after the hashes backtracks. The closing run of spaces and hashes is cut by a loop.
const HEADING_LINE = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const MAX_HEADING = 200;
/** A line longer than this is text, not a heading: it also bounds the work done on a line made of spaces. */
const MAX_HEADING_LINE = 1_000;
/**
 * Above this many chunks a document's small sections are grouped. Only one with a huge number of tiny sections gets
 * here (1,000,000 characters of one-line questions and answers stay under it), and it bounds an ingest's memory.
 */
const GROUP_ABOVE = 15_000;

/** The heading a line is, if any: its level and its title without the closing spaces and hashes. */
function headingOf(line: string): { level: number; title: string } | null {
  if (line.length > MAX_HEADING_LINE) return null;
  const match = HEADING_LINE.exec(line);
  if (!match) return null;
  let end = (match[2] as string).length;
  const title = match[2] as string;
  while (end > 0 && (title[end - 1] === " " || title[end - 1] === "\t" || title[end - 1] === "#")) end--;
  return { level: (match[1] as string).length, title: title.slice(0, end) };
}

/** Splits the text at Markdown headings (a "#" line inside a code fence is not one). */
function sectionsOf(text: string, markdown: boolean): Section[] {
  const sections: Section[] = [];
  const stack: { level: number; title: string }[] = [];
  let current: Section = { headingStart: 0, titled: false, start: 0, end: text.length, headingPath: [] };
  let fence: string | null = null;
  let offset = 0;
  while (offset <= text.length) {
    const newline = text.indexOf("\n", offset);
    const lineEnd = newline === -1 ? text.length : newline;
    const line = text.slice(offset, lineEnd);
    if (markdown) {
      const fenced = FENCE.exec(line)?.[1];
      if (fenced && fence === null) fence = fenced;
      else if (fenced && fence !== null && fenced[0] === fence[0] && fenced.length >= fence.length) fence = null;
      const heading = fence === null && !fenced ? headingOf(line) : null;
      if (heading) {
        current.end = offset;
        sections.push(current);
        const { level } = heading;
        while (stack.length > 0 && (stack.at(-1) as { level: number }).level >= level) stack.pop();
        const title = heading.title.slice(0, MAX_HEADING).trim();
        if (title) stack.push({ level, title });
        const long = heading.title.length > MAX_HEADING;
        current = {
          headingStart: offset,
          titled: title !== "",
          // A title cut in the path is kept whole in the content.
          start: long ? offset : Math.min(lineEnd + 1, text.length),
          end: text.length,
          headingPath: stack.map((entry) => entry.title),
        };
      }
    }
    if (newline === -1) break;
    offset = newline + 1;
  }
  current.end = text.length;
  sections.push(current);
  return sections;
}

/** The headings two paths share, outermost first. */
function commonPath(a: string[], b: string[]): string[] {
  let shared = 0;
  while (shared < a.length && a[shared] === b[shared]) shared++;
  return a.slice(0, shared);
}

/** Joins consecutive sections while they fit in one chunk, with their heading lines in the text and the headings they share as the path. */
function groupSmall(sections: Section[]): Section[] {
  const groups: Section[] = [];
  for (const section of sections) {
    const last = groups.at(-1);
    if (last && section.end - last.headingStart <= CHUNK_TARGET) {
      last.start = last.headingStart;
      last.end = section.end;
      last.headingPath = commonPath(last.headingPath, section.headingPath);
    } else {
      groups.push({ ...section });
    }
  }
  return groups;
}

/** The paragraphs of a span, as spans: runs of text separated by blank lines. */
function paragraphsOf(text: string, { start, end }: Span): Span[] {
  const paragraphs: Span[] = [];
  const blank = /\n[ \t]*\n/g;
  let from = start;
  const body = text.slice(start, end);
  for (const match of body.matchAll(blank)) {
    paragraphs.push({ start: from, end: start + match.index });
    from = start + match.index + match[0].length;
  }
  paragraphs.push({ start: from, end });
  return paragraphs.filter((paragraph) => text.slice(paragraph.start, paragraph.end).trim() !== "");
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

/** Cuts a paragraph that is too long into pieces of about CHUNK_TARGET, at a sentence, a space, or anywhere. */
function splitLong(text: string, { start, end }: Span): Span[] {
  const pieces: Span[] = [];
  let from = start;
  while (end - from > UNIT_MAX) {
    const limit = from + CHUNK_TARGET;
    const window = text.slice(from + Math.floor(CHUNK_TARGET / 2), limit);
    let cut = -1;
    const sentence = /[.!?。]["')\]]*(?:\s|$)|\n/g;
    for (const match of window.matchAll(sentence)) cut = from + Math.floor(CHUNK_TARGET / 2) + match.index + match[0].length;
    if (cut === -1) {
      const space = window.search(/\s\S*$/);
      cut = space === -1 ? limit : from + Math.floor(CHUNK_TARGET / 2) + space + 1;
    }
    if (isHighSurrogate(text.charCodeAt(cut - 1))) cut -= 1;
    pieces.push({ start: from, end: cut });
    from = cut;
    while (from < end && /\s/.test(text.charAt(from))) from += 1;
  }
  pieces.push({ start: from, end });
  return pieces;
}

/** Where the overlap of the next chunk starts: up to CHUNK_OVERLAP characters back from `end`, at a word start. */
function overlapStart(text: string, { start, end }: Span, floor: number): number {
  const wanted = Math.max(floor, end - CHUNK_OVERLAP, start);
  if (wanted === start) return start;
  const tail = text.slice(wanted, end);
  const space = tail.search(/\s/);
  if (space === -1) return isHighSurrogate(text.charCodeAt(wanted - 1)) ? wanted - 1 : wanted;
  return wanted + space + 1;
}

function pageAt(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  let found = 0;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if ((starts[middle] as number) <= offset) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found + 1;
}

/**
 * Chunks a document: by Markdown headings first, then by paragraphs packed up to about CHUNK_TARGET
 * characters (CHUNK_MAX at most), each chunk repeating the last CHUNK_OVERLAP characters of the one
 * before it inside the same section. A chunk is a slice of the text, so it keeps its page: the page
 * where its own text starts, not the overlap it repeats. Deterministic, and linear in the length of the text.
 * Past GROUP_ABOVE chunks the small sections are grouped, so the number of chunks follows the length of the text.
 */
export function chunkDocument(text: string, options: ChunkOptions): Chunk[] {
  const sections = sectionsOf(text, options.markdown);
  const chunks = chunkSections(text, sections, options.pageStarts);
  return chunks.length > GROUP_ABOVE ? chunkSections(text, groupSmall(sections), options.pageStarts) : chunks;
}

function chunkSections(text: string, sections: Section[], pageStarts: ChunkOptions["pageStarts"]): Chunk[] {
  const chunks: Chunk[] = [];
  const emit = (span: Span, headingPath: string[]) => {
    const raw = text.slice(span.start, span.end);
    const content = raw.trim();
    if (content === "") return;
    // The page of the chunk's own text, not of the overlap it borrows from the page before.
    const start = Math.max(span.core ?? span.start, span.start + (raw.length - raw.trimStart().length));
    chunks.push({
      position: chunks.length,
      headingPath,
      page: pageStarts && pageStarts.length > 0 ? pageAt(pageStarts, start) : null,
      content,
    });
  };

  for (const [index, section] of sections.entries()) {
    const units = paragraphsOf(text, section).flatMap((paragraph) =>
      paragraph.end - paragraph.start > UNIT_MAX ? splitLong(text, paragraph) : [paragraph],
    );
    let current: Span | null = null;
    for (const unit of units) {
      if (current === null) {
        current = { ...unit };
      } else if (unit.end - current.start > CHUNK_TARGET) {
        emit(current, section.headingPath);
        current = { start: overlapStart(text, current, section.start), end: unit.end, core: unit.start };
        // Never start the new chunk before the end of the unit it carries if that would pass the maximum.
        if (current.end - current.start > CHUNK_MAX) current.start = unit.start;
      } else {
        current.end = unit.end;
      }
    }
    if (current) {
      emit(current, section.headingPath);
    } else if (section.titled && (sections[index + 1]?.headingPath.length ?? 0) <= section.headingPath.length) {
      // Nothing under the heading, and no section below it that carries it in its path: its own line is the text.
      emit({ start: section.headingStart, end: section.end }, section.headingPath);
    }
  }
  return chunks;
}

/** What is embedded for a chunk: the document name and the heading path in front of the content (KNO-D7). */
export function embeddingInput(documentName: string, chunk: Pick<Chunk, "headingPath" | "content">): string {
  return `${documentName}\n${chunk.headingPath.join(" > ")}\n\n${chunk.content}`;
}
