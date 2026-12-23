import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createBot } from "@/cores/bots";
import { createClient } from "@/cores/clients";
import { MissingApiKeyError } from "@/cores/models";
import { closeDb, createDb, runMigrations } from "@/platform/db";
import type * as Jobs from "@/platform/jobs";
import type * as Models from "@/cores/models";
import { ForbiddenError, NotFoundError, type AdminScope, type Scope } from "@/platform/domain";

import {
  addFile as addFileCore,
  addText as addTextCore,
  agentStatus,
  deleteDocument,
  extractQueued,
  getDocument,
  getOverview,
  ingest,
  listDocuments,
  retryDocument,
  search,
  setAgentEnabled,
  type AddDocumentError,
  type DocumentDetail,
  type DocumentSummary,
} from "./index";
import { INGEST_ATTEMPTS } from "./internal/ingest";
import { QUEUED_PER_USER } from "./internal/limits";
import { buildZip, startFakeEmbeddings, type FakeEmbeddings } from "./internal/test-kit";

const hoisted = vi.hoisted(() => ({
  sent: [] as { name: string; data: unknown; options: unknown }[],
  sendFails: false,
  /** The queue answers with no job, as pg-boss does when it drops a send. */
  sendNull: false,
  embedFailure: null as Error | null,
  /** Runs once, inside the next embed call: what happens to the document while its embeddings are being made. */
  beforeEmbed: null as (() => Promise<void>) | null,
}));

// The queue is not running in tests: the job is run by calling ingest, as the worker would.
vi.mock("@/platform/jobs", async (original) => ({
  ...(await original<typeof Jobs>()),
  sendJob: async (name: string, data: unknown, options: unknown) => {
    if (hoisted.sendFails) throw new Error("queue down");
    if (hoisted.sendNull) return null;
    hoisted.sent.push({ name, data, options });
    return "job";
  },
}));

// A failure that models.embed itself cannot be made to produce without a real environment.
vi.mock("@/cores/models", async (original) => {
  const real = await original<typeof Models>();
  return {
    ...real,
    embed: async (...args: Parameters<typeof real.embed>) => {
      if (hoisted.embedFailure) throw hoisted.embedFailure;
      const hook = hoisted.beforeEmbed;
      hoisted.beforeEmbed = null;
      await hook?.();
      return real.embed(...args);
    },
  };
});

const url = inject("testDatabaseUrl");
const db = createDb(url, { max: 4 });
let fake: FakeEmbeddings;

beforeAll(async () => {
  fake = await startFakeEmbeddings();
  process.env.OPENROUTER_BASE_URL = fake.baseUrl;
  process.env.OPENROUTER_API_KEY = "test-key";
  await runMigrations(url);
});

afterAll(async () => {
  await fake.close();
  await db.$client.end({ timeout: 5 });
  await closeDb();
});

beforeEach(() => {
  fake.mode = "ok";
  fake.requests.length = 0;
  hoisted.sent.length = 0;
  hoisted.sendFails = false;
  hoisted.sendNull = false;
  hoisted.embedFailure = null;
  hoisted.beforeEmbed = null;
});

const admin: AdminScope = { kind: "admin", userId: randomUUID() };
const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));

interface Seeded {
  clientId: string;
  botId: string;
  asClient: Scope;
}

/**
 * The commands hand back only the id of the new document; most tests want to see it, so these read it back.
 * What the commands return itself is checked once, in "returns only the id".
 */
async function addText(scope: Scope, input: Parameters<typeof addTextCore>[1]): Promise<DocumentDetail> {
  return (await getDocument(scope, (await addTextCore(scope, input)).id)) as DocumentDetail;
}
async function addFile(scope: Scope, input: Parameters<typeof addFileCore>[1]): Promise<DocumentDetail> {
  return (await getDocument(scope, (await addFileCore(scope, input)).id)) as DocumentDetail;
}

async function seed(): Promise<Seeded> {
  const clientId = (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;
  const botId = (await createBot(admin, { clientId, name: "Bot", systemPrompt: "Help the visitors.", model: "openai/gpt-x" })).id;
  return { clientId, botId, asClient: { kind: "client", userId: randomUUID(), clientId } };
}

const rows = async <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) => [...(await db.execute<T>(query))];
const run = (documentId: string) => ingest({ documentId });
const extract = (documentId: string) => extractQueued({ documentId });
const texts = (hits: { content: string }[]) => hits.map((hit) => hit.content).join("\n");

/** A document of `paragraphs` paragraphs under one heading, each unique and about 300 characters. */
const longText = (topic: string, paragraphs: number) =>
  `# ${topic}\n\n` + Array.from({ length: paragraphs }, (_unused, index) => `${topic} paragraph ${index}: ${`detail${index} about ${topic} `.repeat(14)}`).join("\n\n");

const FAQ = "Returns are accepted within thirty days of delivery. The parcel must be unopened and include the original receipt for the refund.";
const FAQ_NEW = "Returns are now accepted within sixty days, and the postage label is prepaid by the shop for every faulty product.";

async function readyDocument(seeded: Seeded, name: string, text: string): Promise<DocumentSummary> {
  const added = await addText(admin, { botId: seeded.botId, name, text });
  await run(added.id);
  return { ...added, status: "ready" };
}

describe("addText and the ingest job", () => {
  it("returns only the id of the document, so that a client user's command hands back no data", async () => {
    const { botId } = await seed();
    const text = await addTextCore(admin, { botId, name: "Returns", text: FAQ });
    expect(Object.keys(text)).toEqual(["id"]);
    const file = await addFileCore(admin, { botId, file: { name: "faq.md", bytes: Buffer.from(FAQ) } });
    expect(Object.keys(file)).toEqual(["id"]);
    expect(await getDocument(admin, file.id)).toMatchObject({ name: "faq.md", status: "processing" });
  });

  it("stores the text as processing, queues one job, and the job makes it ready with its chunks", async () => {
    const { botId, clientId } = await seed();
    const added = await addText(admin, { botId, name: " Returns policy ", text: FAQ });
    expect(added).toMatchObject({ botId, name: "Returns policy", type: "text", status: "processing", chunks: 0, replacesId: null, bytes: null, pages: null });
    expect(hoisted.sent).toEqual([{ name: "knowledge.ingest", data: { documentId: added.id }, options: { singletonKey: added.id } }]);

    await run(added.id);
    const detail = await getDocument(admin, added.id);
    expect(detail).toMatchObject({ status: "ready", chunks: 1, embeddingModel: "qwen/qwen3-embedding-8b", embeddingDimensions: 1536, errorCode: null, createdBy: null, warnings: [], preview: FAQ });
    const [chunk] = await rows<{ content: string; embedding_model: string; search_text: string; dims: number; has_tsv: boolean }>(sql`
      select content, embedding_model, search_text, vector_dims(embedding) as dims, search_tsv is not null as has_tsv from kno_chunks where document_id = ${added.id}`);
    expect(chunk).toMatchObject({ content: FAQ, embedding_model: "qwen/qwen3-embedding-8b", dims: 1536, has_tsv: true });
    expect(chunk?.search_text).toBe(FAQ.toLowerCase());

    // What was embedded: the name, the (empty) heading path and the content, with the bot's privacy.
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]).toMatchObject({ input: [`Returns policy\n\n\n${FAQ}`], dimensions: 1536, provider: { data_collection: "deny" } });
    // Each request is a row of cost, attributed to the bot's client.
    expect(await rows(sql`select 1 from mdl_calls where bot_id = ${botId} and client_id = ${clientId} and purpose = 'embedding' and outcome = 'completed'`)).toHaveLength(1);
  });

  it("embeds in batches of 64", async () => {
    const { botId } = await seed();
    const added = await addText(admin, { botId, name: "Big", text: longText("Catalogue", 130) });
    await run(added.id);
    const sizes = fake.requests.map((request) => request.input.length);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe((await getDocument(admin, added.id))?.chunks);
    expect(sizes.slice(0, -1).every((size) => size === 64)).toBe(true);
    expect(sizes.length).toBeGreaterThanOrEqual(2);
    expect(await rows(sql`select 1 from mdl_calls where bot_id = ${botId} and purpose = 'embedding'`)).toHaveLength(sizes.length);
  });

  it("marks the attempt as alive after each batch, so that a long one is not taken for a lost one", async () => {
    const { botId } = await seed();
    const added = await addText(admin, { botId, name: "long", text: longText("warranty", 300) });
    let freshAtSecondBatch: boolean | undefined;
    hoisted.beforeEmbed = async () => {
      // As if the first batch had taken most of an hour.
      await db.execute(sql`update kno_documents set updated_at = now() - interval '45 minutes' where id = ${added.id}`);
      hoisted.beforeEmbed = async () => {
        const [row] = await rows<{ fresh: boolean }>(sql`select updated_at > now() - interval '1 minute' as fresh from kno_documents where id = ${added.id}`);
        freshAtSecondBatch = row?.fresh;
      };
    };
    await run(added.id);
    expect(freshAtSecondBatch).toBe(true);
  });

  it("is idempotent: a job for a missing, ready or already running document does nothing", async () => {
    const seeded = await seed();
    const ready = await readyDocument(seeded, "a.txt", FAQ);
    const requests = fake.requests.length;
    await run(ready.id);
    await run(randomUUID());
    await ingest({ documentId: "not-a-uuid" });
    await ingest({});
    expect(fake.requests).toHaveLength(requests);
    expect(await rows(sql`select 1 from kno_chunks where document_id = ${ready.id}`)).toHaveLength(1);
  });

  it("records the change in the audit log with field names and no text", async () => {
    const { botId } = await seed();
    const added = await addText(admin, { botId, name: "Audited", text: FAQ });
    const entries = await rows<{ action: string; fields: string[]; actor_type: string }>(sql`
      select action, fields, actor_type from plt_audit_log where subject_id = ${added.id}`);
    expect(entries).toEqual([{ action: "knowledge.add_document", fields: ["name", "type", "text"], actor_type: "admin" }]);
  });

  it("refuses a name that is empty or too long, text that is empty or too long, and stores nothing", async () => {
    const { botId } = await seed();
    await expect(addText(admin, { botId, name: "  ", text: FAQ })).rejects.toMatchObject({ code: "invalid_input", fields: { name: "required" } });
    await expect(addText(admin, { botId, name: "x".repeat(201), text: FAQ })).rejects.toMatchObject({ fields: { name: "too_long" } });
    await expect(addText(admin, { botId, name: "ok", text: " \n " })).rejects.toMatchObject({ code: "no_text" });
    await expect(addText(admin, { botId, name: "ok", text: "x".repeat(200_001) })).rejects.toMatchObject({ code: "too_large" });
    expect(await rows(sql`select 1 from kno_documents where bot_id = ${botId}`)).toHaveLength(0);
    expect(hoisted.sent).toHaveLength(0);
  });
});

describe("addFile", () => {
  it("adds a Markdown file, keeps its heading path in the chunks and its byte size", async () => {
    const { botId } = await seed();
    const body = Buffer.from(`# Guide\n\n## Sizes\n\nBoots run small, so order one size up when you wear thick socks. \n\n## Care\n\nWipe the leather with a damp cloth and let it dry away from heat.\n`);
    const added = await addFile(admin, { botId, file: { name: "C:\\docs\\guide.md", bytes: body } });
    expect(added).toMatchObject({ name: "guide.md", type: "md", bytes: body.length, status: "processing" });
    await run(added.id);
    const chunks = await rows<{ heading_path: string[]; content: string }>(sql`select heading_path, content from kno_chunks where document_id = ${added.id} order by position`);
    expect(chunks.map((c) => c.heading_path)).toEqual([["Guide", "Sizes"], ["Guide", "Care"]]);
    expect(fake.requests[0]?.input[0]).toMatch(/^guide\.md\nGuide > Sizes\n\nBoots run small/);
  });

  it("stores a PDF and a DOCX as queued documents with their bytes; the extraction job reads them, keeps the text, drops the bytes and hands them to the ingest", async () => {
    const { botId } = await seed();
    const pdf = await addFile(admin, { botId, file: { name: "manual.pdf", bytes: fixture("normal.pdf") } });
    const docx = await addFile(admin, { botId, file: { name: "guide.docx", bytes: fixture("guide.docx") } });
    expect(pdf).toMatchObject({ type: "pdf", status: "queued", bytes: fixture("normal.pdf").length, pages: null, characters: 0, chunks: 0 });
    expect(hoisted.sent.map((job) => job.name)).toEqual(["knowledge.extract", "knowledge.extract"]);
    const stored = await rows<{ bytes: Uint8Array }>(sql`select bytes from kno_uploads where document_id = ${pdf.id}`);
    expect(Buffer.compare(stored[0]?.bytes ?? new Uint8Array(), fixture("normal.pdf"))).toBe(0);

    hoisted.sent.length = 0;
    await Promise.all([extract(pdf.id), extract(docx.id)]);
    expect(hoisted.sent.map((job) => job.name)).toEqual(["knowledge.ingest", "knowledge.ingest"]);
    expect(await rows(sql`select 1 from kno_uploads where document_id in (${pdf.id}, ${docx.id})`)).toEqual([]);
    expect(await getDocument(admin, pdf.id)).toMatchObject({ status: "processing", pages: 3 });
    // Reading it counted as an attempt, and the ingest starts with all of its own.
    expect(await rows(sql`select 1 from kno_documents where id = ${pdf.id} and ingest_attempts = 0`)).toHaveLength(1);
    await Promise.all([run(pdf.id), run(docx.id)]);
    const [first] = await rows<{ page_starts: number[]; page: number }>(sql`
      select d.page_starts, c.page from kno_documents d join kno_chunks c on c.document_id = d.id where d.id = ${pdf.id} order by c.position limit 1`);
    expect(first?.page_starts).toHaveLength(3);
    expect(first?.page).toBe(1);
    expect(await getDocument(admin, docx.id)).toMatchObject({ type: "docx", status: "ready", warnings: expect.arrayContaining(["tables_lost", "images_lost"]) });
    expect((await getDocument(admin, docx.id))?.preview).toContain("# Product guide");
  });

  it("keeps the warnings of lost content and hidden text with the document", async () => {
    const { botId } = await seed();
    const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
    const body = `<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>${"Internal notes about margins. ".repeat(5)}</w:t></w:r><m:oMath/></w:p>`;
    const bytes = buildZip([
      { name: "[Content_Types].xml", data: Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
      { name: "word/document.xml", data: Buffer.from(`<w:document ${ns}><w:body>${body}</w:body></w:document>`) },
    ]);
    const added = await addFile(admin, { botId, file: { name: "notes.docx", bytes } });
    await extract(added.id);
    expect(await getDocument(admin, added.id)).toMatchObject({ status: "processing", warnings: ["content_lost", "hidden_text"] });
  });

  it("refuses at once what needs no reading to refuse, and stores nothing", async () => {
    const { botId } = await seed();
    const refuse = (name: string, bytes: Uint8Array) => addFile(admin, { botId, file: { name, bytes } }).catch((error: unknown) => (error as AddDocumentError).code);
    expect(await refuse("notes.rtf", Buffer.from("{\\rtf1 hello}"))).toBe("unsupported_type");
    expect(await refuse("fake.pdf", Buffer.from("not a pdf"))).toBe("unsupported_type");
    expect(await refuse("fake.docx", Buffer.from("not a zip"))).toBe("unsupported_type");
    expect(await refuse("hollow.docx", Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40)]))).toBe("docx_rejected");
    expect(await refuse("huge.pdf", Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(20 * 1024 * 1024)]))).toBe("too_large");
    expect(await rows(sql`select 1 from kno_documents where bot_id = ${botId}`)).toHaveLength(0);
    expect(await rows(sql`select 1 from kno_uploads`)).toEqual([]);
    expect(hoisted.sent).toEqual([]);
  });

  it.each([
    ["locked.pdf", "encrypted.pdf", "encrypted"],
    ["scan.pdf", "blank.pdf", "no_text"],
  ])("fails a queued %s that cannot be read with the reason as its code, drops its bytes and offers no retry: only a new upload fixes it", async (name, file, code) => {
    const { botId } = await seed();
    const added = await addFile(admin, { botId, file: { name, bytes: fixture(file) } });
    await extract(added.id);
    expect(await getDocument(admin, added.id)).toMatchObject({ status: "failed", errorCode: code });
    expect(await rows(sql`select 1 from kno_uploads where document_id = ${added.id}`)).toEqual([]);
    // A reason of the file, not a fault of the instance: no event, and nothing to ingest again.
    expect(await rows(sql`select 1 from plt_events where code = 'knowledge.extraction_failed' and subject_id = ${botId}`)).toEqual([]);
    await expect(retryDocument(admin, added.id)).rejects.toMatchObject({ code: "not_failed" });
    expect(hoisted.sent.map((job) => job.name)).toEqual(["knowledge.extract"]);
  });

  it("records an event with the code and how the child ended, and nothing of the file, when the extraction itself fails", async () => {
    const { botId } = await seed();
    const added = await addFile(admin, { botId, file: { name: "broken.pdf", bytes: Buffer.from("%PDF-1.4 nothing here") } });
    await extract(added.id);
    expect(await getDocument(admin, added.id)).toMatchObject({ status: "failed", errorCode: "extraction_failed" });
    const [event] = await rows<{ data: unknown; subject_id: string }>(sql`select data, subject_id from plt_events where code = 'knowledge.extraction_failed' and subject_id = ${botId}`);
    // The child answered, so it exited 0: a broken file, not a broken image.
    expect(event?.data).toEqual({ errorCode: "extraction_failed", exitCode: 0, signal: null, spawnError: null });
  });

  it("leaves a deleted, replaced or already read document alone, and fails one whose bytes are gone", async () => {
    const { botId } = await seed();
    const deleted = await addFile(admin, { botId, file: { name: "gone.pdf", bytes: fixture("normal.pdf") } });
    await deleteDocument(admin, deleted.id);
    expect(await rows(sql`select 1 from kno_uploads where document_id = ${deleted.id}`)).toEqual([]);
    await extract(deleted.id);
    await extract(randomUUID());

    const replaced = await addFile(admin, { botId, file: { name: "same.pdf", bytes: fixture("normal.pdf") } });
    const newer = await addFile(admin, { botId, file: { name: "SAME.pdf", bytes: fixture("normal.pdf") } });
    expect(await getDocument(admin, replaced.id)).toBeNull();
    expect(await rows(sql`select 1 from kno_uploads`)).toHaveLength(1);
    await extract(replaced.id);

    await extract(newer.id);
    hoisted.sent.length = 0;
    // A second job for a document that was already read does nothing: it is no longer queued.
    await extract(newer.id);
    expect(hoisted.sent).toEqual([]);
    expect(await getDocument(admin, newer.id)).toMatchObject({ status: "processing" });

    const lost = await addFile(admin, { botId, file: { name: "lost.pdf", bytes: fixture("normal.pdf") } });
    await db.execute(sql`delete from kno_uploads where document_id = ${lost.id}`);
    await extract(lost.id);
    expect(await getDocument(admin, lost.id)).toMatchObject({ status: "failed", errorCode: "extraction_failed" });
  });

  it("keeps a ready document answering while its queued replacement waits, lists it as replacing and swaps when the new one is read and ingested", async () => {
    const { botId } = await seed();
    const original = await addFile(admin, { botId, file: { name: "manual.pdf", bytes: fixture("normal.pdf") } });
    await extract(original.id);
    await run(original.id);
    const replacement = await addFile(admin, { botId, file: { name: "manual.pdf", bytes: fixture("normal.pdf") } });
    expect(replacement.status).toBe("queued");
    const page = await listDocuments(admin, { botId, limit: 10 });
    expect(page.items.map((d) => [d.id, d.status])).toEqual([[original.id, "replacing"]]);
    await extract(replacement.id);
    await run(replacement.id);
    expect((await listDocuments(admin, { botId, limit: 10 })).items.map((d) => [d.id, d.status])).toEqual([[replacement.id, "ready"]]);
  });

  it("lets one user have 20 files waiting and refuses the 21st, while another user can still queue and text files do not count; the instance has no ceiling", async () => {
    const { botId } = await seed();
    const pdf = fixture("normal.pdf");
    const userA: Scope = { kind: "admin", userId: randomUUID() };
    const userB: Scope = { kind: "admin", userId: randomUUID() };
    try {
      for (let index = 0; index < QUEUED_PER_USER; index++) await addFileCore(userA, { botId, file: { name: `a-${index}.pdf`, bytes: pdf } });
      await expect(addFileCore(userA, { botId, file: { name: "a-more.pdf", bytes: pdf } })).rejects.toMatchObject({ code: "too_many_queued" });
      expect(await rows(sql`select 1 from kno_documents where bot_id = ${botId} and name = 'a-more.pdf'`)).toEqual([]);
      // A text file does not wait in that line.
      await expect(addFileCore(userA, { botId, file: { name: "notes.md", bytes: Buffer.from(`# Notes\n\n${FAQ}\n`) } })).resolves.toHaveProperty("id");
      // Another user is not held back by the first one, however many wait in the instance.
      for (let index = 0; index < QUEUED_PER_USER; index++) await addFileCore(userB, { botId, file: { name: `b-${index}.pdf`, bytes: pdf } });
      await expect(addFileCore(userB, { botId, file: { name: "b-more.pdf", bytes: pdf } })).rejects.toMatchObject({ code: "too_many_queued" });
      // Reading one frees a place for its user.
      const [first] = await rows<{ id: string }>(sql`select id from kno_documents where bot_id = ${botId} and name = 'a-1.pdf'`);
      await extract(first?.id ?? "");
      await expect(addFileCore(userA, { botId, file: { name: "a-more.pdf", bytes: pdf } })).resolves.toHaveProperty("id");
    } finally {
      await db.execute(sql`delete from kno_documents where bot_id = ${botId}`);
    }
  });
});

describe("the waiting files of one user, sent at the same time", () => {
  it("never pass the cap, whatever the interleaving", async () => {
    const { botId } = await seed();
    const user: Scope = { kind: "admin", userId: randomUUID() };
    const results = await Promise.allSettled(
      Array.from({ length: QUEUED_PER_USER + 6 }, (_unused, index) => addFileCore(user, { botId, file: { name: `race-${index}.pdf`, bytes: fixture("normal.pdf") } })),
    );
    try {
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(QUEUED_PER_USER);
      expect(await rows(sql`select 1 from kno_documents where bot_id = ${botId} and status = 'queued'`)).toHaveLength(QUEUED_PER_USER);
    } finally {
      await db.execute(sql`delete from kno_documents where bot_id = ${botId}`);
    }
  });
});

describe("replacing a document by name", () => {
  it("keeps answering with the old version until the new one is ready, then swaps them in one step", async () => {
    const seeded = await seed();
    const original = await readyDocument(seeded, "Returns.txt", FAQ);
    const replacement = await addText(admin, { botId: seeded.botId, name: "  returns.TXT ", text: FAQ_NEW });
    expect(replacement).toMatchObject({ status: "processing", replacesId: original.id });

    // Before the job runs: one row in the list, still answering, flagged as being replaced.
    const during = await listDocuments(admin, { botId: seeded.botId, limit: 10 });
    expect(during.items.map((d) => [d.id, d.status])).toEqual([[original.id, "replacing"]]);
    expect(during.total).toBe(1);
    expect(texts(await search(seeded.botId, "returns accepted days", {}))).toContain("thirty days");
    expect(await agentStatus(seeded.botId)).toEqual({ enabled: true, inUse: true });

    await run(replacement.id);
    const after = await listDocuments(admin, { botId: seeded.botId, limit: 10 });
    expect(after.items.map((d) => [d.id, d.status, d.replacesId])).toEqual([[replacement.id, "ready", null]]);
    expect(await getDocument(admin, original.id)).toBeNull();
    expect(await rows(sql`select 1 from kno_chunks where document_id = ${original.id}`)).toHaveLength(0);
    const hits = await search(seeded.botId, "returns accepted days", {});
    expect(texts(hits)).toContain("sixty days");
    expect(texts(hits)).not.toContain("thirty days");
  });

  it("answers with the text of a new version made only of headings", async () => {
    const seeded = await seed();
    const { botId } = seeded;
    await readyDocument(seeded, "Hours", "We open from Monday to Friday, mornings only.");
    const next = await readyDocument(seeded, "Hours", "# Opening hours: Monday to Saturday\n# Telephone: 555 0100");
    expect(await getDocument(admin, next.id)).toMatchObject({ status: "ready", chunks: 2 });
    expect(texts(await search(botId, "telephone", {}))).toContain("555 0100");
  });
  it("keeps the old version when the new one fails, lists the failed replacement and swaps after a retry", async () => {
    const seeded = await seed();
    const original = await readyDocument(seeded, "Returns.txt", FAQ);
    const replacement = await addText(admin, { botId: seeded.botId, name: "Returns.txt", text: FAQ_NEW });

    fake.mode = 500;
    for (let attempt = 1; attempt < INGEST_ATTEMPTS; attempt++) {
      await expect(run(replacement.id)).rejects.toThrow("Model call failed");
      expect((await getDocument(admin, replacement.id))?.status).toBe("processing");
    }
    await run(replacement.id); // the last attempt does not throw: it marks the document failed
    expect(await getDocument(admin, replacement.id)).toMatchObject({ status: "failed", errorCode: "models.call_failed", replacesId: original.id });
    const [{ attempts }] = (await rows<{ attempts: number }>(sql`select ingest_attempts as attempts from kno_documents where id = ${replacement.id}`)) as [{ attempts: number }];
    expect(attempts).toBe(INGEST_ATTEMPTS);
    expect(await rows(sql`select data from plt_events where code = 'knowledge.ingest_failed' and subject_id = ${replacement.id}`)).toEqual([
      { data: { botId: seeded.botId, errorCode: "models.call_failed" } },
    ]);

    fake.mode = "ok";
    const listed = await listDocuments(admin, { botId: seeded.botId, limit: 10 });
    expect(listed.items.map((d) => [d.id, d.status]).toSorted()).toEqual([[original.id, "ready"], [replacement.id, "failed"]].toSorted());
    expect(texts(await search(seeded.botId, "returns accepted days", {}))).toContain("thirty days");

    await retryDocument(seeded.asClient, replacement.id);
    expect(await getDocument(admin, replacement.id)).toMatchObject({ status: "processing", errorCode: null });
    expect(hoisted.sent.at(-1)?.data).toEqual({ documentId: replacement.id });
    await run(replacement.id);
    expect((await listDocuments(admin, { botId: seeded.botId, limit: 10 })).items.map((d) => [d.id, d.status])).toEqual([[replacement.id, "ready"]]);
    expect(texts(await search(seeded.botId, "returns accepted days", {}))).toContain("sixty days");
  });

  it("drops a pending or failed version when the same name is uploaded again, and a failed first version too", async () => {
    const seeded = await seed();
    const first = await addText(admin, { botId: seeded.botId, name: "a.txt", text: FAQ });
    const second = await addText(admin, { botId: seeded.botId, name: "A.txt", text: FAQ_NEW });
    expect(await getDocument(admin, first.id)).toBeNull();
    expect(second.replacesId).toBeNull();
    await run(second.id);

    const third = await addText(admin, { botId: seeded.botId, name: "a.txt", text: FAQ });
    const fourth = await addText(admin, { botId: seeded.botId, name: "a.txt", text: FAQ_NEW });
    expect(await getDocument(admin, third.id)).toBeNull();
    expect(fourth.replacesId).toBe(second.id);
    expect(await rows(sql`select 1 from kno_documents where bot_id = ${seeded.botId}`)).toHaveLength(2);
  });

  it("serializes two uploads of the same name at once: one document survives and the other version waits behind it", async () => {
    const { botId } = await seed();
    const [a, b] = await Promise.all([addText(admin, { botId, name: "Race.txt", text: FAQ }), addText(admin, { botId, name: "race.txt", text: FAQ_NEW })]);
    const live = await rows<{ id: string }>(sql`select id from kno_documents where bot_id = ${botId}`);
    expect(live).toHaveLength(1);
    expect([a.id, b.id]).toContain(live[0]?.id);
  });
});

describe("failures of the ingest job", () => {
  it("fails at once, without retrying, on a client error from the model and on a missing key", async () => {
    const seeded = await seed();
    const refused = await addText(admin, { botId: seeded.botId, name: "refused", text: FAQ });
    fake.mode = 400;
    await run(refused.id);
    expect(await getDocument(admin, refused.id)).toMatchObject({ status: "failed", errorCode: "models.call_failed" });

    const keyless = await addText(admin, { botId: seeded.botId, name: "keyless", text: FAQ });
    hoisted.embedFailure = new MissingApiKeyError();
    await run(keyless.id);
    expect(await getDocument(admin, keyless.id)).toMatchObject({ status: "failed", errorCode: "models.missing_key" });
    const [{ attempts }] = (await rows<{ attempts: number }>(sql`select ingest_attempts as attempts from kno_documents where id = ${keyless.id}`)) as [{ attempts: number }];
    expect(attempts).toBe(1);
  });

  it("retries an unexpected error and, on the last attempt, fails the document as ingest_failed rather than as a model failure", async () => {
    const seeded = await seed();
    const added = await addText(admin, { botId: seeded.botId, name: "unlucky", text: FAQ });
    hoisted.embedFailure = new Error("connection lost");
    for (let attempt = 1; attempt < INGEST_ATTEMPTS; attempt++) {
      await expect(run(added.id)).rejects.toThrow("connection lost");
      expect((await getDocument(admin, added.id))?.status).toBe("processing");
    }
    await run(added.id);
    expect(await getDocument(admin, added.id)).toMatchObject({ status: "failed", errorCode: "ingest_failed" });
    expect(await rows(sql`select data from plt_events where code = 'knowledge.ingest_failed' and subject_id = ${added.id}`)).toEqual([
      { data: { botId: seeded.botId, errorCode: "ingest_failed" } },
    ]);
  });

  it("fails a document that could not be queued, with its text kept, and retries it", async () => {
    const { botId } = await seed();
    hoisted.sendFails = true;
    const added = await addText(admin, { botId, name: "stuck", text: FAQ });
    expect(added).toMatchObject({ status: "failed", errorCode: "ingest_not_queued" });
    expect((await getDocument(admin, added.id))?.preview).toBe(FAQ);
    hoisted.sendFails = false;
    await retryDocument(admin, added.id);
    await run(added.id);
    expect(await getDocument(admin, added.id)).toMatchObject({ status: "ready" });
  });

  it("fails a queued file the queue did not take at once, and drops its bytes, instead of leaving it queued for the sweep", async () => {
    const { botId } = await seed();
    hoisted.sendFails = true;
    const added = await addFile(admin, { botId, file: { name: "manual.pdf", bytes: fixture("normal.pdf") } });
    expect(added).toMatchObject({ status: "failed", errorCode: "ingest_not_queued" });
    expect(await rows(sql`select 1 from kno_uploads where document_id = ${added.id}`)).toEqual([]);
  });

  it("cleans control and bidi characters out of a name, so a NUL cannot make the insert fail", async () => {
    const { botId } = await seed();
    const added = await addText(admin, { botId, name: "Re\u0000tu\u202Erns\u2067 \u200Bpolicy\u0007", text: FAQ });
    expect(added.name).toBe("Returns policy");
    const file = await addFile(admin, { botId, file: { name: "gu\u0000ide\u202E.md", bytes: Buffer.from(FAQ) } });
    expect(file.name).toBe("guide.md");
    await expect(addText(admin, { botId, name: "\u0000\u200B", text: FAQ })).rejects.toMatchObject({ fields: { name: "required" } });
  });

  it("leaves an unexpected database error as a code, with no query parameters and no cause", async () => {
    const { botId } = await seed();
    const secret = "SECRET-TEXT-OF-A-DOCUMENT-0000";
    await db.execute(sql`create or replace function kno_test_boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$`);
    await db.execute(sql`create trigger kno_test_boom before insert on kno_documents for each row when (new.name = 'poison') execute function kno_test_boom()`);
    try {
      const error = await addText(admin, { botId, name: "poison", text: `${FAQ} ${secret}` }).catch((e: Error) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe("Knowledge command failed: P0001");
      expect((error as Error).cause).toBeUndefined();
      expect(JSON.stringify(error)).not.toContain(secret);
    } finally {
      await db.execute(sql`drop trigger kno_test_boom on kno_documents`);
      await db.execute(sql`drop function kno_test_boom()`);
    }
  });

  it("fails a document the queue did not take, even when it answers instead of throwing", async () => {
    const { botId } = await seed();
    hoisted.sendNull = true;
    expect(await addText(admin, { botId, name: "dropped", text: FAQ })).toMatchObject({ status: "failed", errorCode: "ingest_not_queued" });
  });

  it("keeps a document that is only slow out of the retry, and lets a lost job be retried once it is stale", async () => {
    const { botId } = await seed();
    const added = await addText(admin, { botId, name: "slow", text: FAQ });
    expect((await getDocument(admin, added.id))?.stale).toBe(false);
    await expect(retryDocument(admin, added.id)).rejects.toMatchObject({ code: "not_failed" });

    await db.execute(sql`update kno_documents set updated_at = now() - interval '4 hours' where id = ${added.id}`);
    expect(await getDocument(admin, added.id)).toMatchObject({ status: "processing", stale: true });
    expect((await listDocuments(admin, { botId, limit: 10 })).items[0]?.stale).toBe(true);
    hoisted.sent.length = 0;
    await retryDocument(admin, added.id);
    expect(hoisted.sent.map((job) => job.data)).toEqual([{ documentId: added.id }]);
    expect(await getDocument(admin, added.id)).toMatchObject({ status: "processing", stale: false });
    await run(added.id);
    expect((await getDocument(admin, added.id))?.status).toBe("ready");
  });

  it("retries the new version that is stuck when asked for the document it replaces", async () => {
    const seeded = await seed();
    const original = await readyDocument(seeded, "Policy.txt", FAQ);
    const replacement = await addText(admin, { botId: seeded.botId, name: "Policy.txt", text: FAQ_NEW });
    await db.execute(sql`update kno_documents set updated_at = now() - interval '4 hours' where id = ${replacement.id}`);
    expect(await getDocument(admin, original.id)).toMatchObject({ status: "replacing", stale: true });
    hoisted.sent.length = 0;
    await retryDocument(seeded.asClient, original.id);
    expect(hoisted.sent.map((job) => job.data)).toEqual([{ documentId: replacement.id }]);
    expect(await getDocument(admin, original.id)).toMatchObject({ status: "replacing", stale: false });
    await run(replacement.id);
    expect((await listDocuments(admin, { botId: seeded.botId, limit: 10 })).items.map((d) => [d.id, d.status])).toEqual([[replacement.id, "ready"]]);
  });

  it("does not lose a failure it cannot record: the job ends in error, the document stays processing and becomes retryable", async () => {
    const { botId } = await seed();
    const added = await addText(admin, { botId, name: "unlucky", text: FAQ });
    hoisted.embedFailure = new Error("connection lost");
    // markFailed is an UPDATE to status failed: make that one fail, as a database going away would.
    await db.execute(sql`create or replace function kno_test_nofail() returns trigger language plpgsql as $$ begin raise exception 'no'; end $$`);
    await db.execute(sql`create trigger kno_test_nofail before update on kno_documents for each row when (new.status = 'failed') execute function kno_test_nofail()`);
    try {
      for (let attempt = 1; attempt <= INGEST_ATTEMPTS; attempt++) await expect(run(added.id)).rejects.toThrow("connection lost");
    } finally {
      await db.execute(sql`drop trigger kno_test_nofail on kno_documents`);
      await db.execute(sql`drop function kno_test_nofail()`);
    }
    expect((await getDocument(admin, added.id))?.status).toBe("processing");
    await db.execute(sql`update kno_documents set updated_at = now() - interval '4 hours' where id = ${added.id}`);
    hoisted.embedFailure = null;
    await retryDocument(admin, added.id);
    await run(added.id);
    expect((await getDocument(admin, added.id))?.status).toBe("ready");
  });

  it("retries only failed documents", async () => {
    const seeded = await seed();
    const ready = await readyDocument(seeded, "ready.txt", FAQ);
    await expect(retryDocument(admin, ready.id)).rejects.toMatchObject({ code: "not_failed" });
    await expect(retryDocument(admin, randomUUID())).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("delete", () => {
  it("deletes the document with its chunks and any version of it that is waiting", async () => {
    const seeded = await seed();
    const original = await readyDocument(seeded, "gone.txt", FAQ);
    const waiting = await addText(admin, { botId: seeded.botId, name: "gone.txt", text: FAQ_NEW });
    await deleteDocument(seeded.asClient, original.id);
    expect(await rows(sql`select 1 from kno_documents where bot_id = ${seeded.botId}`)).toHaveLength(0);
    expect(await rows(sql`select 1 from kno_chunks where bot_id = ${seeded.botId}`)).toHaveLength(0);
    await run(waiting.id); // its job finds nothing and ends
    expect(fake.requests).toHaveLength(1);
    expect(await agentStatus(seeded.botId)).toEqual({ enabled: true, inUse: false });
    await expect(deleteDocument(admin, original.id)).rejects.toBeInstanceOf(NotFoundError);
    const entries = await rows<{ action: string }>(sql`select action from plt_audit_log where subject_id = ${original.id} order by id`);
    expect(entries.map((e) => e.action)).toEqual(["knowledge.add_document", "knowledge.delete_document"]);
  });

  it("deleting a failed replacement leaves the original", async () => {
    const seeded = await seed();
    const original = await readyDocument(seeded, "keep.txt", FAQ);
    const replacement = await addText(admin, { botId: seeded.botId, name: "keep.txt", text: FAQ_NEW });
    fake.mode = 400;
    await run(replacement.id);
    await deleteDocument(admin, replacement.id);
    expect((await listDocuments(admin, { botId: seeded.botId, limit: 10 })).items.map((d) => [d.id, d.status])).toEqual([[original.id, "ready"]]);
  });
});

describe("scope", () => {
  it("shows a bot of another client as a missing one, for every command and read", async () => {
    const mine = await seed();
    const theirs = await seed();
    const theirDoc = await readyDocument(theirs, "secret.txt", FAQ);
    // A failed one too, so that a retry that got through would change something.
    hoisted.sendFails = true;
    const theirFailed = await addText(admin, { botId: theirs.botId, name: "stuck.txt", text: FAQ });
    hoisted.sendFails = false;
    expect(theirFailed.status).toBe("failed");
    const auditBefore = await rows(sql`select id from plt_audit_log where subject_id in (${theirDoc.id}, ${theirFailed.id}, ${theirs.botId})`);
    const jobs = hoisted.sent.length;

    await expect(addTextCore(mine.asClient, { botId: theirs.botId, name: "x", text: FAQ })).rejects.toBeInstanceOf(NotFoundError);
    await expect(addFileCore(mine.asClient, { botId: theirs.botId, file: { name: "x.txt", bytes: Buffer.from(FAQ) } })).rejects.toBeInstanceOf(NotFoundError);
    await expect(addTextCore(mine.asClient, { botId: randomUUID(), name: "x", text: FAQ })).rejects.toBeInstanceOf(NotFoundError);
    await expect(retryDocument(mine.asClient, theirFailed.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(retryDocument(mine.asClient, theirDoc.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteDocument(mine.asClient, theirDoc.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteDocument(mine.asClient, theirFailed.id)).rejects.toBeInstanceOf(NotFoundError);

    // Nothing changed: the same two documents in the same state, no job queued, no audit entry, nothing of mine in their bot.
    expect((await listDocuments(admin, { botId: theirs.botId, limit: 10 })).items.map((d) => [d.id, d.status]).toSorted()).toEqual(
      [[theirDoc.id, "ready"], [theirFailed.id, "failed"]].toSorted(),
    );
    expect(hoisted.sent).toHaveLength(jobs);
    expect(await rows(sql`select id from plt_audit_log where subject_id in (${theirDoc.id}, ${theirFailed.id}, ${theirs.botId})`)).toEqual(auditBefore);
    expect(await rows(sql`select 1 from kno_documents where bot_id = ${mine.botId}`)).toHaveLength(0);
    expect(await getDocument(mine.asClient, theirDoc.id)).toBeNull();
    expect(await getOverview(mine.asClient, theirs.botId)).toBeNull();
    expect(await listDocuments(mine.asClient, { botId: theirs.botId, limit: 10 })).toEqual({ items: [], nextCursor: null, total: 0 });
    expect(await getDocument(admin, theirDoc.id)).not.toBeNull();
    expect((await listDocuments(theirs.asClient, { botId: theirs.botId, limit: 10 })).total).toBe(2);
  });

  it("lets only the admin turn the agent's use of knowledge on and off", async () => {
    const seeded = await seed();
    await readyDocument(seeded, "a.txt", FAQ);
    await expect(setAgentEnabled(seeded.asClient as never, seeded.botId, false)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await getOverview(seeded.asClient, seeded.botId)).toEqual({ botId: seeded.botId, agentEnabled: true, inUse: true, documents: 1, chunks: 1, failed: 0, outdated: 0 });
    expect(texts(await search(seeded.botId, "returns accepted days", {}))).toContain("thirty days");
    await setAgentEnabled(admin, seeded.botId, false);
    // Switched off, search itself answers nothing, and does not even embed the question.
    const embedded = fake.requests.length;
    expect(await search(seeded.botId, "returns accepted days", {})).toEqual([]);
    expect(fake.requests).toHaveLength(embedded);
    await setAgentEnabled(admin, seeded.botId, false); // no change: no second entry
    expect(await agentStatus(seeded.botId)).toEqual({ enabled: false, inUse: false });
    expect(await getOverview(admin, seeded.botId)).toMatchObject({ agentEnabled: false, inUse: false });
    expect(await rows(sql`select 1 from plt_audit_log where subject_id = ${seeded.botId} and action = 'knowledge.set_agent_enabled'`)).toHaveLength(1);
    await setAgentEnabled(admin, seeded.botId, true);
    expect(await agentStatus(seeded.botId)).toEqual({ enabled: true, inUse: true });
    await expect(setAgentEnabled(admin, randomUUID(), true)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("agentStatus: no chunk, no use; an unknown bot is off", async () => {
    const seeded = await seed();
    expect(await agentStatus(seeded.botId)).toEqual({ enabled: true, inUse: false });
    const doc = await addText(admin, { botId: seeded.botId, name: "p.txt", text: FAQ });
    // A first version that is processing has no chunks: nothing to find yet. (One being reindexed keeps its old ones.)
    expect((await agentStatus(seeded.botId)).inUse).toBe(false);
    await run(doc.id);
    expect((await agentStatus(seeded.botId)).inUse).toBe(true);
    expect(await agentStatus("nope")).toEqual({ enabled: false, inUse: false });
  });
});

const chunksOf = async (documentId: string) => (await rows<{ n: number }>(sql`select count(*)::int as n from kno_chunks where document_id = ${documentId}`))[0]?.n;

describe("races while a document is being ingested", () => {
  it("stores nothing for a document that is deleted while its embeddings are made, and the original keeps answering", async () => {
    const seeded = await seed();
    const original = await readyDocument(seeded, "Policy.txt", FAQ);
    const replacement = await addText(admin, { botId: seeded.botId, name: "Policy.txt", text: FAQ_NEW });
    hoisted.beforeEmbed = () => deleteDocument(admin, replacement.id);
    await run(replacement.id);
    expect(await chunksOf(replacement.id)).toBe(0);
    expect(await rows(sql`select 1 from kno_documents where id = ${replacement.id}`)).toHaveLength(0);
    expect((await listDocuments(admin, { botId: seeded.botId, limit: 10 })).items.map((d) => [d.id, d.status])).toEqual([[original.id, "ready"]]);
    expect(texts(await search(seeded.botId, "returns accepted days", {}))).toContain("thirty days");
  });

  it("drops the version a newer upload of the same name replaced mid-ingest, and the original answers until the newest is ready", async () => {
    const seeded = await seed();
    const original = await readyDocument(seeded, "Policy.txt", FAQ);
    const older = await addText(admin, { botId: seeded.botId, name: "Policy.txt", text: FAQ_NEW });
    let newest: DocumentSummary | undefined;
    hoisted.beforeEmbed = async () => {
      newest = await addText(admin, { botId: seeded.botId, name: "Policy.txt", text: `${FAQ_NEW} Gift cards are never refunded.` });
    };
    await run(older.id);
    expect(await chunksOf(older.id)).toBe(0);
    expect(newest).toBeDefined();
    // The original still has its chunks and answers; the newest waits.
    expect(await chunksOf(original.id)).toBe(1);
    expect(texts(await search(seeded.botId, "returns accepted days", {}))).toContain("thirty days");
    expect(await getDocument(admin, original.id)).toMatchObject({ status: "replacing" });

    await run((newest as DocumentSummary).id);
    expect((await listDocuments(admin, { botId: seeded.botId, limit: 10 })).items.map((d) => [d.id, d.status])).toEqual([[(newest as DocumentSummary).id, "ready"]]);
    expect(await rows(sql`select 1 from kno_chunks where bot_id = ${seeded.botId}`)).toHaveLength(1);
    expect(texts(await search(seeded.botId, "gift cards refunded", {}))).toContain("Gift cards");
  });
});

describe("limits and lists", () => {
  it("has no ceiling per bot: documents and chunks past the old limits are accepted and ingested", async () => {
    const seeded = await seed();
    await db.execute(sql`
      insert into kno_documents (bot_id, client_id, name, name_key, type, characters, text, status, embedding_model, embedding_dimensions, chunk_count)
      select ${seeded.botId}, ${seeded.clientId}, 'doc ' || n, 'doc ' || n, 'text', 4, 'text', 'ready', 'qwen/qwen3-embedding-8b', 1536, 100 from generate_series(1, 250) n`);
    const added = await addText(admin, { botId: seeded.botId, name: "one more", text: FAQ });
    await run(added.id);
    expect(await getDocument(admin, added.id)).toMatchObject({ status: "ready" });
    // 25,000 chunks by their counts, past the old 20,000: the ingest read none of them. The overview counts the chunks
    // search reads, and only the last document has any stored.
    expect(await getOverview(admin, seeded.botId)).toMatchObject({ documents: 251, chunks: 1 });
  });

  it("lists newest first, pages by cursor and reports the total", async () => {
    const seeded = await seed();
    const ids: string[] = [];
    for (const name of ["a.txt", "b.txt", "c.txt"]) ids.push((await addText(admin, { botId: seeded.botId, name, text: FAQ })).id);
    const first = await listDocuments(admin, { botId: seeded.botId, limit: 2 });
    expect(first.items.map((d) => d.id)).toEqual([ids[2], ids[1]]);
    expect(first.total).toBe(3);
    const second = await listDocuments(admin, { botId: seeded.botId, limit: 2, cursor: first.nextCursor as string });
    expect(second.items.map((d) => d.id)).toEqual([ids[0]]);
    expect(second.nextCursor).toBeNull();
    await expect(listDocuments(admin, { botId: seeded.botId, limit: 2, cursor: "nope" })).rejects.toThrow("Invalid cursor");
  });

  it("builds nothing from a scope-bound cursor of another client", async () => {
    const a = await seed();
    const b = await seed();
    for (const name of ["a.txt", "b.txt"]) await addText(admin, { botId: a.botId, name, text: FAQ });
    const page = await listDocuments(a.asClient, { botId: a.botId, limit: 1 });
    await expect(listDocuments(b.asClient, { botId: b.botId, limit: 1, cursor: page.nextCursor as string })).rejects.toThrow("Invalid cursor");
  });
});
