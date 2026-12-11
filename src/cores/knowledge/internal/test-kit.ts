import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { crc32, deflateRawSync } from "node:zlib";

import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "./limits";
import { normalizeSearchText } from "./text";

/** Builders for the tests of the extraction: hostile archives and PDFs that no tool would write. */

export interface ZipEntry {
  name: string;
  data: Uint8Array;
  /** Sizes the central directory declares when they should differ from the real ones. */
  declared?: { compressed?: number; uncompressed?: number };
}

/** A zip with deflated entries, written by hand so a test controls exactly what the directory says. */
export function buildZip(entries: ZipEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const data = Buffer.from(entry.data);
    const packed = deflateRawSync(data);
    const checksum = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, packed);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(8, 10);
    header.writeUInt32LE(checksum, 16);
    header.writeUInt32LE(entry.declared?.compressed ?? packed.length, 20);
    header.writeUInt32LE(entry.declared?.uncompressed ?? data.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

/** A PDF of `count` blank pages, with a valid cross-reference table. */
export function blankPdf(count: number): Buffer {
  const objects: string[] = [];
  const kids = Array.from({ length: count }, (_unused, index) => `${3 + index} 0 R`).join(" ");
  objects.push("<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${kids}] /Count ${count} >>`);
  for (let index = 0; index < count; index++) objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>");
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const at of offsets) body += `${String(at).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

const STOP_WORDS = new Set("the and for are with that this from you your how can does which what when where who its our any one not but has have was will may too out per all".split(" "));

/**
 * A stand-in for the embedding model: each word of the text lights two fixed dimensions, and the vector
 * is normalized. Two texts that share words are close, which is all the tests of search need.
 */
export function vectorOf(text: string, dimensions: number = EMBEDDING_DIMENSIONS): number[] {
  const vector = Array.from({ length: dimensions }, () => 0);
  for (const word of normalizeSearchText(text).split(/[^a-z0-9]+/)) {
    if (word.length < 3 || STOP_WORDS.has(word)) continue;
    let hash = 2166136261;
    for (const char of word) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
    vector[hash % dimensions] = (vector[hash % dimensions] as number) + 1;
    vector[(hash >>> 11) % dimensions] = (vector[(hash >>> 11) % dimensions] as number) + 1;
  }
  const norm = Math.hypot(...vector) || 1;
  return vector.map((value) => value / norm);
}

export interface FakeEmbeddings {
  /** The embedding requests received, oldest first. */
  requests: { input: string[]; dimensions: unknown; provider: unknown; model: unknown }[];
  /** What the next requests get: vectors, an HTTP error status, or no answer at all ("hang"). */
  mode: "ok" | 500 | 400 | "hang";
  /** How long an answer in "ok" mode is held back. */
  delayMs: number;
  /** Vectors of this size instead of the requested one: a model that ignores `dimensions`. */
  dimensionsOverride?: number;
  /** The rerank requests received, oldest first. */
  reranks: { model: unknown; query: unknown; documents: string[]; top_n: unknown; provider: unknown; session_id?: unknown }[];
  /**
   * What the next rerank requests get: the documents in reverse order (an order the search never gives), only the first
   * of that order (a provider that returns fewer results than asked), or an HTTP error status.
   */
  rerankMode: "reverse" | "partial" | 500;
  /** Requests the client gave up on (closed the connection) before they were answered. */
  abandoned: number;
  baseUrl: string;
  close(): Promise<void>;
}

/** What a Qwen3 embedding query starts with (KNO-D6); the stand-in reads only the query, as the instruction carries no words of it. */
const QUERY_INSTRUCTION = /^Instruct: [^\n]*\nQuery:/;

/**
 * A local OpenRouter that answers POST /embeddings with vectorOf and POST /rerank with the documents in reverse order.
 * Point OPENROUTER_BASE_URL at `baseUrl` before the first getEnv().
 */
export async function startFakeEmbeddings(): Promise<FakeEmbeddings> {
  const fake: FakeEmbeddings = { requests: [], mode: "ok", delayMs: 0, reranks: [], rerankMode: "reverse", abandoned: 0, baseUrl: "", close: async () => {} };
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    if (req.method === "POST" && req.url === "/api/v1/rerank") {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as FakeEmbeddings["reranks"][number];
      fake.reranks.push(body);
      if (typeof fake.rerankMode === "number") return void res.writeHead(fake.rerankMode, { "content-type": "application/json" }).end("{}");
      const results = body.documents.map((_document, index) => ({ index, relevance_score: (index + 1) / body.documents.length })).toReversed();
      const count = fake.rerankMode === "partial" ? 1 : Number(body.top_n);
      return void res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ model: body.model, provider: "Fake", results: results.slice(0, count), usage: { cost: 0.00002, total_tokens: 900 } }));
    }
    if (req.method !== "POST" || req.url !== "/api/v1/embeddings") return void res.writeHead(404).end();
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { input: string[]; dimensions: number; provider: unknown; model: unknown };
    fake.requests.push({ input: body.input, dimensions: body.dimensions, provider: body.provider, model: body.model });
    if (fake.mode === "hang") return void res.on("close", () => (fake.abandoned += 1));
    if (fake.mode !== "ok") return void res.writeHead(fake.mode, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: fake.mode, message: "no" } }));
    if (fake.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, fake.delayMs));
    res.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify({
        id: "embd-test",
        object: "list",
        data: body.input.map((text, index) => ({ object: "embedding", index, embedding: vectorOf(text.replace(QUERY_INSTRUCTION, ""), fake.dimensionsOverride ?? body.dimensions) })),
        model: typeof body.model === "string" ? body.model : EMBEDDING_MODEL,
        usage: { prompt_tokens: 10, total_tokens: 10, cost: 0.000001 },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  fake.close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
  return fake;
}
