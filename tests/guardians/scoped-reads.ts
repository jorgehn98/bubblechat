import { randomUUID } from "node:crypto";

import type { Sql } from "postgres";

import { alertKeyStatus, alertSummaries, createAlertKey, getAlert, regenerateAlertKey } from "@/cores/alerts";
import { createIngestKey, ingestKeyStatus, regenerateIngestKey } from "@/cores/ingest";
import { analyticsSettings, analyticsStatus, botInsights, clientInsights, conversationAnalyses, listAnalyses, unansweredQuestions } from "@/cores/analytics";
import { countUsers, createClientUser, createMcpToken, listMcpTokens, listUsers, setTemporaryPassword, userNames } from "@/cores/access";
import { appearancesOfBots, getAppearance, getDefaultBranding, listAppearances, updateAppearance } from "@/cores/appearances";
import {
  breakdown,
  clientBreakdown,
  clientPricing,
  clientTotal,
  instanceBilling,
  recloseMonth,
  toInstanceCurrency,
} from "@/cores/billing";
import {
  agentModels,
  botsOfClients,
  getAgentSettings,
  getAgentVersion,
  getBot,
  getFeedbackSetting,
  listAgentVersions,
  listBots,
  restoreAgentVersion,
} from "@/cores/bots";
import {
  applyImport,
  exportCsv,
  getCatalogue,
  getImport,
  getRow,
  listImportLines,
  listRows,
  previewImport,
  reviewImport,
  similarRows,
  type ImportOptions,
} from "@/cores/catalogue";
import { getClient, getClients, listClients } from "@/cores/clients";
import {
  conversationClient,
  countConversations,
  countFeedback,
  countMessages,
  erasePerson as eraseConversations,
  exportPerson as exportConversations,
  findPerson as findConversations,
  listConversations,
  minutesSavedByTools,
  retentionFor,
  retentionImpact as conversationsRetentionImpact,
  toolUses,
  transcript,
} from "@/cores/conversations";
import { connection, lastSync, priceTable, projects, projectTokens, sources } from "@/cores/infra";
import { getSettings } from "@/cores/instance";
import { getDocument, getOverview, listDocuments, searchModels, setEmbeddingSettings } from "@/cores/knowledge";
import {
  contactRetention,
  countLeads,
  deliveredContacts,
  erasePerson as eraseLeads,
  exportCsv as exportLeadsCsv,
  exportPerson as exportLeads,
  findByConversations,
  findPerson as findLeads,
  formLabels,
  formLabelsOfBots,
  getForm,
  getLead,
  listLeads,
  minutesSavedByContacts,
  retentionImpact as leadsRetentionImpact,
  testWebhook,
} from "@/cores/leads";
import {
  botModelMetrics,
  botSpendCap,
  callsOfConversation,
  cappedBots,
  capStates,
  clientAccount,
  clientAccounts,
  provisionClientAccount,
  reconcileNow,
  setClientKeyEnabled,
  spendAnomalies,
  tokenUsage,
  usageByConversation,
} from "@/cores/models";
import { getHttpTool, getMcpServer, listTools, refreshMcpServer, testHttpTool, testMcpTool } from "@/cores/tools";
import type { AdminScope, Scope } from "@/platform/domain";

import type { Violation } from "./project";

/**
 * Guardian 5: a client-scoped read never returns another client's data: not in
 * its rows, its totals, its cursors, nor by replaying another client's cursor.
 * Each core with client-scoped reads registers a case here; the harness seeds
 * two clients and reads as each of them, one row per page. Reads by id register
 * in `scopedLookups` instead.
 */
export interface ClientScope {
  readonly kind: "client";
  readonly clientId: string;
}

export interface SeededClient {
  /** Ids of this client's rows (strings or numbers); none may appear in the other client's pages. */
  readonly ids: readonly (string | number)[];
  /** Rows the client's own read must return across all pages, and the total it must report. */
  readonly total: number;
  /** Unique strings seeded into text columns the read projects, so leaks without ids are caught too. */
  readonly markers: readonly string[];
}

export interface PageRequest {
  readonly cursor?: string;
  readonly limit: number;
}

export interface ReadPage {
  readonly rows: readonly unknown[];
  readonly total: number;
  readonly nextCursor: string | null;
}

export interface ScopedRead {
  name: string;
  /** Seeds at least two rows and one marker per client, and returns what each must see. */
  seed(db: Sql, clientA: string, clientB: string): Promise<{ a: SeededClient; b: SeededClient }>;
  /** Runs the read as the client in `scope`; adapt the core's read model to rows, total and cursor. */
  read(db: Sql, scope: ClientScope, page: PageRequest): Promise<ReadPage>;
}

/** Inserts a client row: client-scoped tables reference cli_clients. */
async function seedClient(db: Sql, id: string, name: string): Promise<void> {
  await db`insert into cli_clients (id, name) values (${id}, ${name})`;
}

/**
 * A conversation of the client with one question and one answer, each holding a
 * unique marker. `minutesAgo` orders the client's conversations.
 */
async function seedConversation(db: Sql, clientId: string, minutesAgo: number): Promise<{ id: string; markers: string[] }> {
  const markers = [`marker-${randomUUID()}`, `marker-${randomUUID()}`];
  const [conversation] = await db<{ id: string }[]>`
    insert into cnv_conversations (client_id, bot_id, appearance_id, token_hash, language, expires_at, last_message_at)
    values (${clientId}, ${`bot_${randomUUID()}`}, 'app_guardian', encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'es',
      now() + interval '1 day', now() - make_interval(mins => ${minutesAgo}))
    returning id`;
  const id = (conversation as { id: string }).id;
  await db`
    insert into cnv_messages (conversation_id, role, text)
    values (${id}, 'user', ${markers[0] as string}), (${id}, 'assistant', ${markers[1] as string})`;
  return { id, markers };
}

/** An analysis that worked, whose summaries and unanswered question hold the marker (the reads project them); `minutesAgo` orders the client's. */
async function seedAnalysisRow(db: Sql, clientId: string, botId: string, marker: string, minutesAgo: number): Promise<string> {
  const [row] = await db<{ conversation_id: string }[]>`
    insert into ana_analyses (conversation_id, client_id, bot_id, appearance_id, analyzed_until, analyzed_at, status, summary_es, summary_en, intent, sentiment, resolution, unanswered, model)
    values (gen_random_uuid(), ${clientId}, ${botId}, 'app_guardian', now(), now() - make_interval(mins => ${minutesAgo}), 'done', ${marker}, ${marker}, 'price', 'neutral', 'resolved', array[${marker}::text], 'vendor/model')
    returning conversation_id`;
  return (row as { conversation_id: string }).conversation_id;
}

/** A tool call of the conversation, named with a unique marker; returns the marker. */
async function seedToolCall(db: Sql, conversationId: string): Promise<string> {
  const marker = `marker_${randomUUID().replaceAll("-", "")}`;
  await db`
    insert into cnv_tool_calls (conversation_id, turn_id, name, status, duration_ms, input)
    values (${conversationId}, ${randomUUID()}, ${marker}, 'ok', 5, ${db.json({ note: marker })})`;
  return marker;
}

/** A client with one conversation whose bot and appearance ids are the client's id, and a question and an answer: for the grouped counts. */
async function seedGroupedConversation(db: Sql, clientId: string): Promise<void> {
  await seedClient(db, clientId, `guardian-${clientId}`);
  const [row] = await db<{ id: string }[]>`
    insert into cnv_conversations (client_id, bot_id, appearance_id, token_hash, language, expires_at, last_message_at)
    values (${clientId}, ${clientId}, ${clientId}, encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 'es',
      now() + interval '1 day', now())
    returning id`;
  await db`insert into cnv_messages (conversation_id, role, text) values (${(row as { id: string }).id}, 'user', 'guardian'), (${(row as { id: string }).id}, 'assistant', 'guardian')`;
  await db`
    insert into cnv_tool_calls (conversation_id, turn_id, name, status, duration_ms, time_saved_minutes)
    values (${(row as { id: string }).id}, gen_random_uuid(), 'guardian', 'ok', 1, 5)`;
}

/** A lead that reported minutes, whose bot (a real one, for the foreign key) and appearance are the client's id too. */
async function seedGroupedLead(db: Sql, clientId: string): Promise<void> {
  await seedClient(db, clientId, `guardian-${clientId}`);
  await db`insert into bot_bots (id, client_id, name, system_prompt, model) values (${clientId}, ${clientId}, 'guardian', 'prompt', 'openai/gpt-5.5')`;
  await db`
    insert into led_leads (bot_id, client_id, conversation_id, appearance_id, language, data, email_norm, time_saved_minutes)
    values (${clientId}, ${clientId}, gen_random_uuid(), ${clientId}, 'es', '{"email":"guardian@example.test"}'::jsonb, 'guardian@example.test', 5)`;
}

type GroupedRead = (scope: Scope, input: { by: "client" | "bot" | "appearance"; since: Date; ids?: string[]; botId?: string; clientId?: string }) => Promise<Record<string, number>>;

/** A grouped read asked in every way a page asks it: by the id, without ids (the scope must still apply, on its own), of a bot and of a client. */
async function groupedLookup(read: GroupedRead, scope: ClientScope, id: string) {
  const since = new Date(Date.now() - 86_400_000);
  const as = clientScope(scope);
  const groups = ["client", "bot", "appearance"] as const;
  return {
    named: await Promise.all(groups.map((by) => read(as, { by, since, ids: [id] }))),
    every: await Promise.all(groups.map((by) => read(as, { by, since }))),
    ofBot: await read(as, { by: "appearance", since, botId: id }),
    ofClient: await read(as, { by: "bot", since, clientId: id }),
  };
}

/** Inserts a bot of a client already seeded (the prompt and model are placeholders: no read may return them). */
async function seedBot(db: Sql, clientId: string, name: string): Promise<string> {
  const [row] = await db<{ id: string }[]>`
    insert into bot_bots (client_id, name, system_prompt, model) values (${clientId}, ${name}, 'prompt', 'openai/gpt-5.5') returning id`;
  return (row as { id: string }).id;
}

/** Inserts an appearance of a bot already seeded; the texts are an empty object (no read of it is guarded here). */
async function seedAppearance(db: Sql, clientId: string, botId: string, name: string): Promise<string> {
  const [row] = await db<{ id: string }[]>`
    insert into app_appearances (bot_id, client_id, name, domains, accent, theme, position, texts)
    values (${botId}, ${clientId}, ${name}, '{guardian.example}', '#5b5bd6', 'auto', 'right', '{}'::jsonb) returning id`;
  return (row as { id: string }).id;
}

/**
 * A catalogue of a bot already seeded, with one row per marker (the reference and the searchable text are
 * the marker itself, so a leak shows in the values). Returns the ids of the rows.
 */
async function seedCatalogue(db: Sql, clientId: string, botId: string, markers: readonly string[]): Promise<string[]> {
  const columns = db.json([{ key: "sku", label: "sku", agentVisible: true, searchable: true }]);
  await db`insert into cat_catalogues (bot_id, client_id, columns, ref_key) values (${botId}, ${clientId}, ${columns}, 'sku')`;
  const ids: string[] = [];
  for (const marker of markers) {
    const [row] = await db<{ id: string }[]>`
      insert into cat_rows (bot_id, ref, ref_norm, ref_compact, data, content_hash, search_text)
      values (${botId}, ${marker}, ${marker}, ${marker.replaceAll("-", "")}, ${db.json({ sku: marker })}, 'guardian', ${marker})
      returning id`;
    ids.push((row as { id: string }).id);
  }
  return ids;
}

/** A lead of a bot already seeded, with the marker in its email (which the read model projects). */
async function seedLead(db: Sql, clientId: string, botId: string, marker: string, minutesAgo: number): Promise<string> {
  const email = `${marker}@example.test`;
  const [row] = await db<{ id: string }[]>`
    insert into led_leads (bot_id, client_id, conversation_id, appearance_id, language, data, email_norm, created_at)
    values (${botId}, ${clientId}, gen_random_uuid(), gen_random_uuid(), 'es', jsonb_build_object('email', ${email}::text), ${email},
      now() - make_interval(mins => ${minutesAgo}))
    returning id`;
  return (row as { id: string }).id;
}

/** A ready document of a bot already seeded, named with the marker (which the list and the detail project). */
async function seedDocument(db: Sql, clientId: string, botId: string, name: string): Promise<string> {
  const [row] = await db<{ id: string }[]>`
    insert into kno_documents (bot_id, client_id, name, name_key, type, characters, text, status, embedding_model, embedding_dimensions)
    values (${botId}, ${clientId}, ${name}, ${name.toLowerCase()}, 'text', 4, 'text', 'ready', 'qwen/qwen3-embedding-8b', 1536) returning id`;
  return (row as { id: string }).id;
}

/** A one-column CSV with one row, whose reference is the marker. */
const csvOf = (marker: string) => ({ name: "guardian.csv", bytes: new TextEncoder().encode(`sku\n${marker}\n`) });

/** The bot and the options of each prepared import the import cases seeded: a read of an import names both. */
const importsById = new Map<string, { botId: string; options: ImportOptions }>();

/** What a call about an import id with no seeded import (unknown, malformed or the other client's) asks for: nothing the scope can see. */
const importTarget = (importId: string) =>
  importsById.get(importId) ?? { botId: randomUUID(), options: { refColumn: "sku", deleteMissingRows: false, removeMissingColumns: false } };

/** Seeds a client, its bot and one prepared import (made by the admin) whose file holds a marker; returns the import id. */
async function seedImport(db: Sql, clientId: string): Promise<{ id: string; marker: string }> {
  await seedClient(db, clientId, `guardian-${clientId}`);
  const botId = await seedBot(db, clientId, "guardian bot");
  const marker = `marker-${clientId}`;
  const prepared = await previewImport({ kind: "admin", userId: randomUUID() }, { botId, file: csvOf(marker) });
  importsById.set(prepared.importId, { botId, options: prepared.options });
  return { id: prepared.importId, marker };
}

/** The import cases look the same from outside: one prepared import per client, read by its id. */
async function seedImports(db: Sql, clientA: string, clientB: string) {
  const [a, b] = [await seedImport(db, clientA), await seedImport(db, clientB)];
  return { a: a.id, b: b.id, markers: { a: [a.marker], b: [b.marker] } };
}

const clientScope = (scope: ClientScope) => ({ kind: "client" as const, userId: randomUUID(), clientId: scope.clientId });

/** The bot each client of the appearances case was seeded with: a read of appearances is of one bot. */
const botOf = new Map<string, string>();
/** The same for the catalogue case. */
const catalogueBotOf = new Map<string, string>();
/** The same for the knowledge documents case. */
const knowledgeBotOf = new Map<string, string>();

/** A wide period for the reads of analyses: they take a range, and the guardian only cares who sees the rows. */
const anyTime = { from: new Date(Date.UTC(2000, 0, 1)), to: new Date(Date.UTC(2999, 0, 1)) };

export const scopedReads: ScopedRead[] = [
  {
    name: "analytics.listAnalyses",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string): Promise<SeededClient> => {
        const botId = `bot_${randomUUID()}`;
        const markers = [`marker-${randomUUID()}`, `marker-${randomUUID()}`];
        const ids = [];
        for (const [index, marker] of markers.entries()) ids.push(await seedAnalysisRow(db, clientId, botId, marker, index + 1));
        return { ids, total: ids.length, markers };
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    async read(_db, scope, { cursor, limit }) {
      const page = await listAnalyses(clientScope(scope), { ...anyTime, cursor, limit });
      return { rows: page.items, total: page.total, nextCursor: page.nextCursor };
    },
  },
  {
    name: "appearances.listAppearances",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string): Promise<SeededClient> => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const botId = await seedBot(db, clientId, "guardian bot");
        botOf.set(clientId, botId);
        const markers = [`marker-${randomUUID()}`, `marker-${randomUUID()}`];
        const ids = [];
        for (const marker of markers) ids.push(await seedAppearance(db, clientId, botId, marker));
        return { ids, total: ids.length, markers };
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    async read(_db, scope, { cursor, limit }) {
      const botId = botOf.get(scope.clientId);
      if (botId === undefined) throw new Error("appearances.listAppearances: read before seed");
      const page = await listAppearances(clientScope(scope), { botId, cursor, limit });
      return { rows: page.items, total: page.total, nextCursor: page.nextCursor };
    },
  },
  {
    name: "knowledge.listDocuments",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string): Promise<SeededClient> => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const botId = await seedBot(db, clientId, "guardian bot");
        knowledgeBotOf.set(clientId, botId);
        const markers = [`marker-${randomUUID()}`, `marker-${randomUUID()}`];
        const ids = [];
        for (const marker of markers) ids.push(await seedDocument(db, clientId, botId, marker));
        return { ids, total: ids.length, markers };
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    async read(_db, scope, { cursor, limit }) {
      const botId = knowledgeBotOf.get(scope.clientId);
      if (botId === undefined) throw new Error("knowledge.listDocuments: read before seed");
      const page = await listDocuments(clientScope(scope), { botId, cursor, limit });
      return { rows: page.items, total: page.total, nextCursor: page.nextCursor };
    },
  },
  {
    name: "catalogue.listRows",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string): Promise<SeededClient> => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const botId = await seedBot(db, clientId, "guardian bot");
        catalogueBotOf.set(clientId, botId);
        const markers = [`marker-${randomUUID()}`, `marker-${randomUUID()}`];
        const ids = await seedCatalogue(db, clientId, botId, markers);
        return { ids, total: ids.length, markers };
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    async read(_db, scope, { cursor, limit }) {
      const botId = catalogueBotOf.get(scope.clientId);
      if (botId === undefined) throw new Error("catalogue.listRows: read before seed");
      const page = await listRows(clientScope(scope), { botId, cursor, limit });
      return { rows: page.items, total: page.total, nextCursor: page.nextCursor };
    },
  },
  {
    name: "bots.listBots",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string): Promise<SeededClient> => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const markers = [`marker-${randomUUID()}`, `marker-${randomUUID()}`];
        const ids = [];
        for (const marker of markers) ids.push(await seedBot(db, clientId, marker));
        return { ids, total: ids.length, markers };
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    async read(_db, scope, { cursor, limit }) {
      const page = await listBots(clientScope(scope), { cursor, limit });
      return { rows: page.items, total: page.total, nextCursor: page.nextCursor };
    },
  },
  {
    name: "leads.listLeads",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string): Promise<SeededClient> => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const botId = await seedBot(db, clientId, "guardian bot");
        const markers = [`marker-${randomUUID()}`, `marker-${randomUUID()}`];
        const ids = [];
        for (const [index, marker] of markers.entries()) ids.push(await seedLead(db, clientId, botId, marker, index + 1));
        return { ids, total: ids.length, markers };
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    async read(_db, scope, { cursor, limit }) {
      const page = await listLeads(clientScope(scope), { cursor, limit });
      return { rows: page.items, total: page.total, nextCursor: page.nextCursor };
    },
  },
  {
    name: "access.listUsers",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string): Promise<SeededClient> => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const markers = [`marker-${randomUUID()}`, `marker-${randomUUID()}`];
        const ids: string[] = [];
        for (const marker of markers) {
          const [row] = await db<{ id: string }[]>`
            insert into acc_user (name, email, role, client_id)
            values (${marker}, ${`${marker}@example.test`}, 'user', ${clientId}) returning id`;
          ids.push((row as { id: string }).id);
        }
        return { ids, total: ids.length, markers };
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    async read(_db, scope, { cursor, limit }) {
      const page = await listUsers(clientScope(scope), { cursor, limit });
      return { rows: page.items, total: page.total, nextCursor: page.nextCursor };
    },
  },
  {
    name: "conversations.listConversations",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string): Promise<SeededClient> => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const seeded = [await seedConversation(db, clientId, 1), await seedConversation(db, clientId, 2)];
        return { ids: seeded.map(({ id }) => id), total: seeded.length, markers: seeded.flatMap(({ markers }) => markers) };
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    async read(_db, scope, { cursor, limit }) {
      const page = await listConversations(clientScope(scope), { cursor, limit });
      return { rows: page.items, total: page.total, nextCursor: page.nextCursor };
    },
  },
];
/** A cursor no read can accept; another client's cursor must be treated exactly like it. */
export const invalidCursor = "invalid-cursor";

export async function checkScopedReads(db: Sql, reads: readonly ScopedRead[]): Promise<Violation[]> {
  const violations: Violation[] = [];
  for (const read of reads) {
    const report = (reason: string, message: string) =>
      violations.push({ guardian: "scoped-reads", key: `${read.name} [${reason}]`, message: `${read.name}: ${message}` });
    const clientA = randomUUID();
    const clientB = randomUUID();
    const seeded = await read.seed(db, clientA, clientB);
    if ([seeded.a, seeded.b].some((s) => s.ids.length < 2 || s.total < 2 || s.markers.length === 0)) {
      report("weak-seed", "seed at least two rows and one marker per client, or paging and cursors go unchecked");
      continue;
    }
    const clients = [
      { id: clientA, own: seeded.a, other: { id: clientB, ...seeded.b } },
      { id: clientB, own: seeded.b, other: { id: clientA, ...seeded.a } },
    ];
    for (const { id, own, other } of clients) {
      const scope: ClientScope = { kind: "client", clientId: id };
      const foreign = { ids: other.ids, markers: [other.id, ...other.markers] };
      let rows = 0;
      let firstCursor: string | undefined;
      let cursor: string | undefined;
      // Bounded: a read that never exhausts would otherwise hang the suite.
      for (let pages = 0; ; pages++) {
        if (pages > seeded.a.ids.length + seeded.b.ids.length + 1) {
          report("pagination", `reading as ${id} never runs out of pages`);
          break;
        }
        const page = await read.read(db, scope, { cursor, limit: 1 });
        rows += page.rows.length;
        const leaked = [...findForeign(page.rows, foreign), ...findForeign(decodeCursor(page.nextCursor), foreign)];
        if (leaked.length > 0) report("row-leak", `reading as ${id}, page ${pages + 1} holds data of ${other.id}: ${leaked.join(", ")}`);
        if (page.total !== own.total) report("total-leak", `reading as ${id} reports total ${page.total}, expected ${own.total}`);
        if (page.nextCursor === null) break;
        firstCursor ??= page.nextCursor;
        cursor = page.nextCursor;
      }
      if (rows !== own.total) report("row-count", `reading as ${id} pages through ${rows} rows, expected ${own.total}`);
      if (firstCursor === undefined) {
        report("pagination", `reading as ${id} with limit 1 returned no cursor for ${own.total} rows`);
        continue;
      }
      // Replaying this client's cursor as the other client must behave like an invalid cursor.
      const otherScope: ClientScope = { kind: "client", clientId: other.id };
      const replayed = await outcome(() => read.read(db, otherScope, { cursor: firstCursor, limit: 1 }));
      const invalid = await outcome(() => read.read(db, otherScope, { cursor: invalidCursor, limit: 1 }));
      if (replayed !== invalid) {
        report("cursor-crossing", `${other.id} accepts the cursor of ${id}: ${replayed} instead of ${invalid}`);
      }
    }
  }
  return violations;
}

/**
 * Guardian 5 for reads by id: an id the scope cannot see gets exactly the
 * answer of an id that does not exist, and so does a malformed id. Each core
 * with a client-scoped read by id registers a case here.
 */
export interface ScopedLookup {
  name: string;
  /**
   * Seeds one record per client and returns their ids. `markers` are unique strings seeded into the
   * records' children (messages, tool calls): a read must show its own and never the other client's.
   */
  seed(
    db: Sql,
    clientA: string,
    clientB: string,
  ): Promise<{ a: string; b: string; markers?: { a: readonly string[]; b: readonly string[] } }>;
  /** Runs the read by id as the client in `scope`. */
  lookup(db: Sql, scope: ClientScope, id: string): Promise<unknown>;
}

/** The first day of the current UTC month, or of the one before: the money reads only take recent months. */
const monthStart = (monthsAgo = 0) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1)).toISOString().slice(0, 10);
};

const seedAppearances: ScopedLookup["seed"] = async (db, clientA, clientB) => {
  const of = async (clientId: string) => {
    await seedClient(db, clientId, `guardian-${clientId}`);
    return seedAppearance(db, clientId, await seedBot(db, clientId, "guardian bot"), "guardian appearance");
  };
  return { a: await of(clientA), b: await of(clientB) };
};

export const scopedLookups: ScopedLookup[] = [
  {
    // The month's total of a client, by its own id. Each has a fee of its own (nothing else to convert or add), which
    // is its total: another client's id must answer as a client that does not exist.
    name: "billing.clientTotal",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string, fee: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        await db`insert into bil_client_pricing (client_id, monthly_fee, updated_by) values (${clientId}, ${fee}, 'guardian')`;
        return { id: clientId, markers: [fee] };
      };
      const [a, b] = [await of(clientA, "731931.17"), await of(clientB, "842042.28")];
      return { a: a.id, b: b.id, markers: { a: a.markers, b: b.markers } };
    },
    lookup: (_db, scope, id) => clientTotal(clientScope(scope), { clientId: id }),
  },
  {
    // The summary of a bot: another client's bot, an unknown one and a malformed id all answer the same empty summary.
    name: "analytics.botInsights",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        const botId = `bot_${randomUUID()}`;
        for (const minutesAgo of [1, 2]) await seedAnalysisRow(db, clientId, botId, `marker-${randomUUID()}`, minutesAgo);
        return botId;
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    lookup: (_db, scope, id) => botInsights(clientScope(scope), { botId: id, ...anyTime }),
  },
  {
    // The summary of every bot of a client, by the client's id: another client's, an unknown one and a malformed id
    // all answer the same empty summary.
    name: "analytics.clientInsights",
    async seed(db, clientA, clientB) {
      for (const [clientId, analyses] of [[clientA, 2], [clientB, 3]] as const) {
        for (let minutesAgo = 1; minutesAgo <= analyses; minutesAgo++) await seedAnalysisRow(db, clientId, `bot_${randomUUID()}`, `marker-${randomUUID()}`, minutesAgo);
      }
      // The summary holds no id or text of the rows: how many each client has is what tells them apart.
      return { a: clientA, b: clientB, markers: { a: ['"analyzed":2'], b: ['"analyzed":3'] } };
    },
    lookup: (_db, scope, id) => clientInsights(clientScope(scope), { clientId: id, ...anyTime }),
  },
  {
    // Takes a Scope and holds nothing of any client: the instance's switch and idle minutes, the same for everyone
    // (ANA-D10). Registered so the static half sees it; there is no id it could cross.
    name: "analytics.analyticsStatus",
    async seed(_db, clientA, clientB) {
      return { a: clientA, b: clientB };
    },
    lookup: (_db, scope) => analyticsStatus(clientScope(scope)),
  },
  {
    // The analysis of a conversation: another client's, an unknown one and a malformed id all answer an empty list.
    name: "analytics.conversationAnalyses",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        const marker = `marker-${randomUUID()}`;
        return { id: await seedAnalysisRow(db, clientId, `bot_${randomUUID()}`, marker, 1), marker };
      };
      const [a, b] = [await of(clientA), await of(clientB)];
      return { a: a.id, b: b.id, markers: { a: [a.marker], b: [b.marker] } };
    },
    lookup: (_db, scope, id) => conversationAnalyses(clientScope(scope), [id]),
  },
  {
    // A bot's unanswered questions: another client's bot, an unknown one and a malformed id all answer an empty list.
    name: "analytics.unansweredQuestions",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        const botId = `bot_${randomUUID()}`;
        const marker = `marker-${randomUUID()}`;
        await seedAnalysisRow(db, clientId, botId, marker, 1);
        return { botId, marker };
      };
      const [a, b] = [await of(clientA), await of(clientB)];
      return { a: a.botId, b: b.botId, markers: { a: [a.marker], b: [b.marker] } };
    },
    lookup: (_db, scope, id) => unansweredQuestions(clientScope(scope), { botId: id, ...anyTime }),
  },
  {
    name: "appearances.getAppearance",
    seed: seedAppearances,
    lookup: (_db, scope, id) => getAppearance(clientScope(scope), id),
  },
  {
    // A command that answers the version of what it saved: another client's id must answer as a missing one.
    name: "appearances.updateAppearance",
    seed: seedAppearances,
    lookup: (_db, scope, id) => updateAppearance(clientScope(scope), id, { texts: { es: { welcome: "guardian welcome" } } }),
  },
  {
    name: "catalogue.getCatalogue",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const botId = await seedBot(db, clientId, "guardian bot");
        await seedCatalogue(db, clientId, botId, [`marker-${randomUUID()}`]);
        return botId;
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    lookup: (_db, scope, id) => getCatalogue(clientScope(scope), id),
  },
  {
    // Not paginated, so it is a lookup: by the bot id, with a search every seeded marker matches. A foreign
    // or malformed bot must answer exactly as a missing one (an empty list), though the search would match.
    name: "catalogue.similarRows",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const botId = await seedBot(db, clientId, "guardian bot");
        await seedCatalogue(db, clientId, botId, [`marker-${randomUUID()}`]);
        return botId;
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    lookup: (_db, scope, id) => similarRows(clientScope(scope), { botId: id, search: "marker" }),
  },
  {
    name: "catalogue.getRow",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const botId = await seedBot(db, clientId, "guardian bot");
        return (await seedCatalogue(db, clientId, botId, [`marker-${randomUUID()}`]))[0] as string;
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    lookup: (_db, scope, id) => getRow(clientScope(scope), id),
  },
  {
    // A client may export its own catalogue only: the CSV holds the seeded references, and another client's bot
    // answers as a missing one (null).
    name: "catalogue.exportCsv",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const botId = await seedBot(db, clientId, "guardian bot");
        const marker = `marker-${randomUUID()}`;
        await seedCatalogue(db, clientId, botId, [marker]);
        return { botId, marker };
      };
      const [a, b] = [await of(clientA), await of(clientB)];
      return { a: a.botId, b: b.botId, markers: { a: [a.marker], b: [b.marker] } };
    },
    async lookup(_db, scope, id) {
      const exported = await exportCsv(clientScope(scope), id, { delimiter: "," });
      if (exported === null) return null;
      let csv = "";
      for await (const piece of exported.chunks) csv += piece;
      return { filename: exported.filename, csv };
    },
  },
  {
    // By the bot id: the preview shows the file's first rows, which hold the caller's own marker; another client's
    // bot must answer as a missing one (NotFoundError).
    name: "catalogue.previewImport",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        return seedBot(db, clientId, "guardian bot");
      };
      return { a: await of(clientA), b: await of(clientB), markers: { a: [`marker-${clientA}`], b: [`marker-${clientB}`] } };
    },
    lookup: (_db, scope, id) => previewImport(clientScope(scope), { botId: id, file: csvOf(`marker-${scope.clientId}`) }),
  },
  {
    // By the import id: another client's prepared import, named with its bot, must answer as an unknown one.
    name: "catalogue.getImport",
    seed: seedImports,
    lookup(_db, scope, id) {
      const { botId } = importTarget(id);
      return getImport(clientScope(scope), { botId, importId: id });
    },
  },
  {
    // By the import id: the lines of another client's import hold its markers and must answer as an unknown one.
    name: "catalogue.listImportLines",
    seed: seedImports,
    lookup(_db, scope, id) {
      const { botId } = importTarget(id);
      return listImportLines(clientScope(scope), { botId, importId: id, kind: "inserted" });
    },
  },
  {
    name: "catalogue.reviewImport",
    seed: seedImports,
    lookup(_db, scope, id) {
      const { botId, options } = importTarget(id);
      return reviewImport(clientScope(scope), { botId, importId: id, options });
    },
  },
  {
    // Applying writes: a foreign import must neither be applied nor answer differently from an unknown one. Its
    // result has no text of the file, so there is no marker to look for.
    name: "catalogue.applyImport",
    async seed(db, clientA, clientB) {
      const seeded = await seedImports(db, clientA, clientB);
      return { a: seeded.a, b: seeded.b };
    },
    lookup(_db, scope, id) {
      const { botId, options } = importTarget(id);
      return applyImport(clientScope(scope), { botId, importId: id, options, confirmLargeDelete: false });
    },
  },
  {
    name: "knowledge.getDocument",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const marker = `marker-${randomUUID()}`;
        return { id: await seedDocument(db, clientId, await seedBot(db, clientId, "guardian bot"), marker), marker };
      };
      const [a, b] = [await of(clientA), await of(clientB)];
      return { a: a.id, b: b.id, markers: { a: [a.marker], b: [b.marker] } };
    },
    lookup: (_db, scope, id) => getDocument(clientScope(scope), id),
  },
  {
    // By the bot's id: a bot of another client, a malformed id and an unknown one all answer null.
    name: "knowledge.getOverview",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const botId = await seedBot(db, clientId, "guardian bot");
        await seedDocument(db, clientId, botId, `marker-${randomUUID()}`);
        return botId;
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    lookup: (_db, scope, id) => getOverview(clientScope(scope), id),
  },
  {
    name: "bots.getBot",
    async seed(db, clientA, clientB) {
      await seedClient(db, clientA, `guardian-${clientA}`);
      await seedClient(db, clientB, `guardian-${clientB}`);
      return { a: await seedBot(db, clientA, "guardian bot"), b: await seedBot(db, clientB, "guardian bot") };
    },
    lookup: (_db, scope, id) => getBot(clientScope(scope), id),
  },
  {
    name: "leads.getLead",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        return seedLead(db, clientId, await seedBot(db, clientId, "guardian bot"), `marker-${randomUUID()}`, 1);
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    lookup: (_db, scope, id) => getLead(clientScope(scope), id),
  },
  {
    name: "leads.formLabels",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const botId = await seedBot(db, clientId, "guardian bot");
        const marker = `marker-${randomUUID()}`;
        await db`
          insert into led_forms (bot_id, client_id, enabled, fields)
          values (${botId}, ${clientId}, false, ${db.json([{ key: "email", labels: { es: marker, en: marker }, type: "email", required: true }])})`;
        return botId;
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    lookup: (_db, scope, id) => formLabels(clientScope(scope), id),
  },
  {
    // By the bot's id, as the contacts list asks: the labels are the markers; another client's bot answers as an unknown one ({}).
    name: "leads.formLabelsOfBots",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const botId = await seedBot(db, clientId, "guardian bot");
        const marker = `marker-${randomUUID()}`;
        await db`
          insert into led_forms (bot_id, client_id, enabled, fields)
          values (${botId}, ${clientId}, false, ${db.json([{ key: "email", labels: { es: marker, en: marker }, type: "email", required: true }])})`;
        return { botId, marker };
      };
      const [a, b] = [await of(clientA), await of(clientB)];
      return { a: a.botId, b: b.botId, markers: { a: [a.marker], b: [b.marker] } };
    },
    lookup: (_db, scope, id) => formLabelsOfBots(clientScope(scope), [id]),
  },
  {
    name: "leads.contactRetention",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        return seedBot(db, clientId, "guardian bot");
      };
      return { a: await of(clientA), b: await of(clientB) };
    },
    lookup: (_db, scope, id) => contactRetention(clientScope(scope), id),
  },
  {
    // By the bot id, as the leads page filters: the CSV holds the caller's own email marker, and another client's
    // bot answers as a missing one (no rows, only the header). The call with no filter must hold the scope on
    // its own: the other client's marker must not come back.
    name: "leads.exportCsv",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const botId = await seedBot(db, clientId, "guardian bot");
        const marker = `marker-${randomUUID()}`;
        await seedLead(db, clientId, botId, marker, 1);
        return { botId, marker };
      };
      const [a, b] = [await of(clientA), await of(clientB)];
      return { a: a.botId, b: b.botId, markers: { a: [a.marker], b: [b.marker] } };
    },
    async lookup(_db, scope, id) {
      const read = async (filters: { botId?: string }) => {
        const exported = await exportLeadsCsv(clientScope(scope), filters, { locale: "en" });
        let csv = "";
        for await (const piece of exported.chunks) csv += piece;
        return { rowCount: exported.rowCount, csv };
      };
      return { ofBot: await read({ botId: id }), every: await read({}) };
    },
  },
  {
    name: "clients.getClient",
    async seed(db, clientA, clientB) {
      await seedClient(db, clientA, `guardian-${clientA}`);
      await seedClient(db, clientB, `guardian-${clientB}`);
      return { a: clientA, b: clientB };
    },
    lookup: (_db, scope, id) => getClient(clientScope(scope), id),
  },
  {
    // Grouped read of a page of clients: the result is keyed by client id, so a client's own id is its marker.
    name: "clients.getClients",
    async seed(db, clientA, clientB) {
      await seedClient(db, clientA, `guardian-${clientA}`);
      await seedClient(db, clientB, `guardian-${clientB}`);
      return { a: clientA, b: clientB, markers: { a: [`guardian-${clientA}`], b: [`guardian-${clientB}`] } };
    },
    lookup: (_db, scope, id) => getClients(clientScope(scope), { ids: [id] }),
  },
  {
    name: "access.countUsers",
    async seed(db, clientA, clientB) {
      for (const clientId of [clientA, clientB]) {
        await seedClient(db, clientId, `guardian-${clientId}`);
        await db`insert into acc_user (name, email, role, client_id) values ('guardian', ${`${clientId}@example.test`}, 'user', ${clientId})`;
      }
      return { a: clientA, b: clientB, markers: { a: [clientA], b: [clientB] } };
    },
    lookup: (_db, scope, id) => countUsers(clientScope(scope), { clientIds: [id] }),
  },
  {
    // By the client's id: the bots' names are the markers; another client's id answers as an unknown one ({}).
    name: "bots.botsOfClients",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const marker = `marker-${randomUUID()}`;
        await seedBot(db, clientId, marker);
        return marker;
      };
      const [a, b] = [await of(clientA), await of(clientB)];
      return { a: clientA, b: clientB, markers: { a: [a], b: [b] } };
    },
    lookup: (_db, scope, id) => botsOfClients(clientScope(scope), { clientIds: [id], perClient: 3 }),
  },
  {
    // By the bot's id: the appearances' names are the markers; another client's bot answers as an unknown one ({}).
    name: "appearances.appearancesOfBots",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        const botId = await seedBot(db, clientId, "guardian bot");
        const marker = `marker-${randomUUID()}`;
        await seedAppearance(db, clientId, botId, marker);
        return { botId, marker };
      };
      const [a, b] = [await of(clientA), await of(clientB)];
      return { a: a.botId, b: b.botId, markers: { a: [a.marker], b: [b.marker] } };
    },
    lookup: (_db, scope, id) => appearancesOfBots(clientScope(scope), { botIds: [id], perBot: 3 }),
  },
  {
    // The conversation's bot and appearance ids are the client's id, so one id names the same
    // client's group in the three counts and a foreign id must come back empty in all of them.
    // The calls without `ids` and with `botId` return whole results: each client's holds its own id
    // and a leak of the other's shows as that id (the marker).
    name: "conversations.countConversations",
    async seed(db, clientA, clientB) {
      for (const clientId of [clientA, clientB]) await seedGroupedConversation(db, clientId);
      return { a: clientA, b: clientB, markers: { a: [clientA], b: [clientB] } };
    },
    async lookup(_db, scope, id) {
      const since = new Date(Date.now() - 86_400_000);
      const as = clientScope(scope);
      const named = (by: "client" | "bot" | "appearance") => countConversations(as, { by, since, ids: [id] });
      // Without `ids` the scope must still apply, on its own: the other client's id must never come back.
      const every = (by: "client" | "bot" | "appearance") => countConversations(as, { by, since });
      return {
        client: await named("client"),
        bot: await named("bot"),
        appearance: await named("appearance"),
        everyClient: await every("client"),
        everyBot: await every("bot"),
        everyAppearance: await every("appearance"),
        // The bot's page asks like this: appearances of one bot, no ids.
        ofBot: await countConversations(as, { by: "appearance", since, botId: id }),
        // And `metrics` like this: by creation, of one client.
        created: await countConversations(as, { by: "bot", since, date: "created" }),
        ofClient: await countConversations(as, { by: "bot", since, date: "created", clientId: id }),
      };
    },
  },
  {
    // As conversations.countConversations, over the messages: one visitor message and one answer per client.
    name: "conversations.countMessages",
    async seed(db, clientA, clientB) {
      for (const clientId of [clientA, clientB]) await seedGroupedConversation(db, clientId);
      return { a: clientA, b: clientB, markers: { a: [clientA], b: [clientB] } };
    },
    async lookup(_db, scope, id) {
      const since = new Date(Date.now() - 86_400_000);
      const as = clientScope(scope);
      const named = (by: "client" | "bot" | "appearance") => countMessages(as, { by, since, ids: [id] });
      const every = (by: "client" | "bot" | "appearance") => countMessages(as, { by, since });
      return {
        client: await named("client"),
        bot: await named("bot"),
        appearance: await named("appearance"),
        everyClient: await every("client"),
        everyBot: await every("bot"),
        everyAppearance: await every("appearance"),
        ofBot: await countMessages(as, { by: "appearance", since, botId: id }),
        ofClient: await countMessages(as, { by: "bot", since, clientId: id }),
      };
    },
  },
  {
    // As conversations.countMessages, over the visitor's rating of one assistant answer per client.
    name: "conversations.countFeedback",
    async seed(db, clientA, clientB) {
      for (const clientId of [clientA, clientB]) {
        await seedGroupedConversation(db, clientId);
        await db`
          update cnv_messages m set feedback = 'positive', feedback_at = now()
          from cnv_conversations c
          where m.conversation_id = c.id and c.bot_id = ${clientId} and m.role = 'assistant'`;
      }
      return { a: clientA, b: clientB, markers: { a: [clientA], b: [clientB] } };
    },
    async lookup(_db, scope, id) {
      const since = new Date(Date.now() - 86_400_000);
      const as = clientScope(scope);
      const named = (by: "client" | "bot" | "appearance") => countFeedback(as, { by, since, ids: [id] });
      const every = (by: "client" | "bot" | "appearance") => countFeedback(as, { by, since });
      return {
        client: await named("client"),
        bot: await named("bot"),
        appearance: await named("appearance"),
        everyClient: await every("client"),
        everyBot: await every("bot"),
        everyAppearance: await every("appearance"),
        ofBot: await countFeedback(as, { by: "appearance", since, botId: id }),
        ofClient: await countFeedback(as, { by: "bot", since, clientId: id }),
      };
    },
  },
  {
    // As conversations.countMessages, over the minutes the tool calls reported.
    name: "conversations.minutesSavedByTools",
    async seed(db, clientA, clientB) {
      for (const clientId of [clientA, clientB]) await seedGroupedConversation(db, clientId);
      return { a: clientA, b: clientB, markers: { a: [clientA], b: [clientB] } };
    },
    lookup: (_db, scope, id) => groupedLookup(minutesSavedByTools, scope, id),
  },
  {
    name: "leads.minutesSavedByContacts",
    async seed(db, clientA, clientB) {
      for (const clientId of [clientA, clientB]) await seedGroupedLead(db, clientId);
      return { a: clientA, b: clientB, markers: { a: [clientA], b: [clientB] } };
    },
    lookup: (_db, scope, id) => groupedLookup(minutesSavedByContacts, scope, id),
  },
  {
    name: "leads.countLeads",
    async seed(db, clientA, clientB) {
      for (const clientId of [clientA, clientB]) await seedGroupedLead(db, clientId);
      return { a: clientA, b: clientB, markers: { a: [clientA], b: [clientB] } };
    },
    async lookup(_db, scope, id) {
      const since = new Date(Date.now() - 86_400_000);
      const as = clientScope(scope);
      const named = (by: "client" | "bot" | "appearance") => countLeads(as, { by, since, ids: [id] });
      const every = (by: "client" | "bot" | "appearance") => countLeads(as, { by, since });
      return {
        client: await named("client"),
        bot: await named("bot"),
        appearance: await named("appearance"),
        everyClient: await every("client"),
        everyBot: await every("bot"),
        everyAppearance: await every("appearance"),
        ofBot: await countLeads(as, { by: "appearance", since, botId: id }),
        ofClient: await countLeads(as, { by: "bot", since, clientId: id }),
      };
    },
  },
  {
    // The analysis tabs list by ids: another client's conversation is absent, like an unknown or a malformed id.
    name: "conversations.listConversations",
    async seed(db, clientA, clientB) {
      const of = async (clientId: string) => {
        await seedClient(db, clientId, `guardian-${clientId}`);
        return seedConversation(db, clientId, 1);
      };
      const [a, b] = [await of(clientA), await of(clientB)];
      return { a: a.id, b: b.id, markers: { a: a.markers, b: b.markers } };
    },
    lookup: (_db, scope, id) => listConversations(clientScope(scope), { ids: [id], limit: 25 }),
  },
  {
    // As conversations.countConversations: each client's whole results hold its own id, and a leak shows as the other's.
    name: "models.tokenUsage",
    async seed(db, clientA, clientB) {
      for (const clientId of [clientA, clientB]) {
        await db`
          insert into mdl_calls (turn_id, step, client_id, bot_id, appearance_id, purpose, key_mode, model_requested, input_tokens, output_tokens, outcome, cost_state)
          values (${randomUUID()}, 0, ${clientId}, ${clientId}, ${clientId}, 'chat', 'client', 'openai/gpt-5.5', 10, 20, 'completed', 'unavailable')`;
      }
      return { a: clientA, b: clientB, markers: { a: [clientA], b: [clientB] } };
    },
    async lookup(_db, scope, id) {
      const since = new Date(Date.now() - 86_400_000);
      const as = clientScope(scope);
      const named = (by: "client" | "bot" | "appearance") => tokenUsage(as, { by, since, ids: [id] });
      // Without `ids` the scope must still apply, on its own.
      const every = (by: "client" | "bot" | "appearance") => tokenUsage(as, { by, since });
      return {
        client: await named("client"),
        bot: await named("bot"),
        appearance: await named("appearance"),
        everyClient: await every("client"),
        everyBot: await every("bot"),
        everyAppearance: await every("appearance"),
        ofBot: await tokenUsage(as, { by: "appearance", since, botId: id }),
        ofClient: await tokenUsage(as, { by: "bot", since, clientId: id }),
      };
    },
  },
  {
    // Another client's conversation, an unknown one and a malformed id all answer null; its own, with or
    // without messages, answers its client's id (the one the scope already has).
    name: "conversations.conversationClient",
    async seed(db, clientA, clientB) {
      await seedClient(db, clientA, `guardian-${clientA}`);
      await seedClient(db, clientB, `guardian-${clientB}`);
      return { a: (await seedConversation(db, clientA, 1)).id, b: (await seedConversation(db, clientB, 1)).id };
    },
    lookup: (_db, scope, id) => conversationClient(clientScope(scope), id),
  },
  {
    name: "conversations.transcript",
    async seed(db, clientA, clientB) {
      await seedClient(db, clientA, `guardian-${clientA}`);
      await seedClient(db, clientB, `guardian-${clientB}`);
      const of = async (clientId: string) => {
        const { id, markers } = await seedConversation(db, clientId, 1);
        return { id, markers: [...markers, await seedToolCall(db, id)] };
      };
      const [a, b] = [await of(clientA), await of(clientB)];
      return { a: a.id, b: b.id, markers: { a: a.markers, b: b.markers } };
    },
    lookup: (_db, scope, id) => transcript(clientScope(scope), id),
  },
];

/** An id in no valid format; reads must answer it as they answer a missing id. */
export const malformedId = "not-a-valid-id";

export async function checkScopedLookups(db: Sql, lookups: readonly ScopedLookup[]): Promise<Violation[]> {
  const violations: Violation[] = [];
  for (const lookup of lookups) {
    const report = (reason: string, message: string) =>
      violations.push({ guardian: "scoped-reads", key: `${lookup.name} [${reason}]`, message: `${lookup.name}: ${message}` });
    const clientA = randomUUID();
    const clientB = randomUUID();
    const ids = await lookup.seed(db, clientA, clientB);
    for (const [clientId, own, foreign, ownMarkers, foreignMarkers] of [
      [clientA, ids.a, ids.b, ids.markers?.a ?? [], ids.markers?.b ?? []],
      [clientB, ids.b, ids.a, ids.markers?.b ?? [], ids.markers?.a ?? []],
    ] as const) {
      const scope: ClientScope = { kind: "client", clientId };
      const read = (id: string) => outcome(() => lookup.lookup(db, scope, id));
      const ownResult = await read(own);
      const ownMissing = ownResult.startsWith("error") || ownResult === "result null" || ownResult === "result undefined";
      if (ownMissing) report("own-missing", `${clientId} cannot read its own record ${own}: ${ownResult}`);
      // A weak seed hides a leak: the read must return its own children, and none of the other client's.
      for (const marker of ownMarkers) {
        if (!ownMissing && !ownResult.includes(marker)) report("own-incomplete", `${clientId} reading ${own} does not return the seeded ${marker}`);
      }
      for (const marker of foreignMarkers) {
        if (ownResult.includes(marker)) report("row-leak", `${clientId} reading ${own} returns ${marker} of the other client`);
      }
      // A random uuid stands for an id that exists nowhere.
      const missing = await read(randomUUID());
      const crossed = await read(foreign);
      if (crossed !== missing) report("foreign-differs", `${clientId} reading ${foreign} of the other client gets ${crossed} instead of ${missing}`);
      const malformed = await read(malformedId);
      if (malformed !== missing) report("malformed-differs", `${clientId} reading a malformed id gets ${malformed} instead of ${missing}`);
    }
  }
  return violations;
}
/**
 * Guardian 5 for the calls that only the admin may make and that return data: reads, and commands
 * that hand something back (a temporary password). A client scope gets ForbiddenError, never data;
 * an admin scope does not get ForbiddenError, so a function that always throws cannot pass. The
 * arguments are placeholders that reach no data: the scope is checked first, and with an admin scope
 * the call ends in a not-found or an empty result, writing nothing.
 */
export interface AdminOnlyRead {
  name: string;
  /** Runs the call as `scope`. */
  call(scope: Scope): Promise<unknown>;
}

const placeholderUser = () => ({ clientId: randomUUID(), userId: randomUUID() });

const anyWindow = { since: new Date(0), until: new Date() };

export const adminOnlyReads: AdminOnlyRead[] = [
  // The placeholder client has no key and no alerts: the admin gets NotFoundError or nothing, and nothing is written.
  { name: "alerts.createAlertKey", call: (scope) => createAlertKey(scope, randomUUID()) },
  { name: "alerts.regenerateAlertKey", call: (scope) => regenerateAlertKey(scope, randomUUID()) },
  { name: "alerts.alertKeyStatus", call: (scope) => alertKeyStatus(scope, randomUUID()) },
  { name: "alerts.getAlert", call: (scope) => getAlert(scope, randomUUID()) },
  { name: "alerts.alertSummaries", call: (scope) => alertSummaries(scope, [randomUUID()]) },
  // The placeholder client has no ingest key: the admin gets NotFoundError or nothing, and nothing is written.
  { name: "ingest.createIngestKey", call: (scope) => createIngestKey(scope, randomUUID()) },
  { name: "ingest.regenerateIngestKey", call: (scope) => regenerateIngestKey(scope, randomUUID()) },
  { name: "ingest.ingestKeyStatus", call: (scope) => ingestKeyStatus(scope, randomUUID()) },
  { name: "analytics.analyticsSettings", call: (scope) => analyticsSettings(scope) },
  {
    name: "access.createClientUser",
    call: (scope) => createClientUser(scope, { clientId: randomUUID(), email: "guardian@example.test", name: "Guardian" }),
  },
  { name: "access.setTemporaryPassword", call: (scope) => setTemporaryPassword(scope, placeholderUser()) },
  { name: "access.userNames", call: (scope) => userNames(scope, [randomUUID()]) },
  // A command that hands back the token; an empty name fails its validation after the scope check, so nothing is written.
  { name: "access.createMcpToken", call: (scope) => createMcpToken(scope, { name: "", personalData: false }) },
  { name: "access.listMcpTokens", call: (scope) => listMcpTokens(scope) },
  { name: "appearances.getDefaultBranding", call: (scope) => getDefaultBranding(scope) },
  { name: "billing.instanceBilling", call: (scope) => instanceBilling(scope) },
  // The placeholder client does not exist, so the call ends in NotFoundError after the scope check.
  { name: "billing.clientPricing", call: (scope) => clientPricing(scope, { clientId: randomUUID() }) },
  { name: "billing.breakdown", call: (scope) => breakdown(scope, { month: monthStart(), clientIds: [] }) },
  { name: "billing.clientBreakdown", call: (scope) => clientBreakdown(scope, { clientId: randomUUID(), month: monthStart() }) },
  { name: "billing.toInstanceCurrency", call: (scope) => toInstanceCurrency(scope, { amountUsd: "1", day: monthStart() }) },
  // A command that hands back data; the placeholder client does not exist, so nothing is closed.
  { name: "billing.recloseMonth", call: (scope) => recloseMonth(scope, { clientId: randomUUID(), month: monthStart(1) }) },
  { name: "bots.agentModels", call: (scope) => agentModels(scope, { botIds: [randomUUID()] }) },
  // The placeholder bot does not exist: NotFoundError after the scope check.
  { name: "knowledge.searchModels", call: (scope) => searchModels(scope as AdminScope, randomUUID()) },
  // A command that hands back an estimate; the empty model fails its validation after the scope check, so nothing is called or written.
  { name: "knowledge.setEmbeddingSettings", call: (scope) => setEmbeddingSettings(scope as AdminScope, { botId: randomUUID(), model: "", provider: null, providerOnly: false }) },
  { name: "bots.getAgentSettings", call: (scope) => getAgentSettings(scope, randomUUID()) },
  { name: "bots.getFeedbackSetting", call: (scope) => getFeedbackSetting(scope, randomUUID()) },
  { name: "bots.listAgentVersions", call: (scope) => listAgentVersions(scope, { botId: randomUUID(), limit: 10 }) },
  { name: "bots.getAgentVersion", call: (scope) => getAgentVersion(scope, randomUUID(), "1") },
  // The placeholder bot does not exist: NotFoundError after the scope check.
  { name: "bots.restoreAgentVersion", call: (scope) => restoreAgentVersion(scope, randomUUID(), "1") },
  { name: "clients.listClients", call: (scope) => listClients(scope, { limit: 10 }) },
  { name: "infra.connection", call: (scope) => connection(scope) },
  { name: "infra.lastSync", call: (scope) => lastSync(scope) },
  { name: "infra.priceTable", call: (scope) => priceTable(scope) },
  { name: "infra.projects", call: (scope) => projects(scope) },
  { name: "infra.projectTokens", call: (scope) => projectTokens(scope) },
  { name: "infra.sources", call: (scope) => sources(scope) },
  { name: "instance.getSettings", call: (scope) => getSettings(scope) },
  { name: "conversations.erasePerson", call: (scope) => eraseConversations(scope, []) },
  { name: "conversations.exportPerson", call: (scope) => exportConversations(scope, []) },
  { name: "conversations.findPerson", call: (scope) => findConversations(scope, { conversationId: randomUUID() }) },
  { name: "conversations.retentionFor", call: (scope) => retentionFor(scope, randomUUID()) },
  { name: "conversations.retentionImpact", call: (scope) => conversationsRetentionImpact(scope, randomUUID(), 3) },
  { name: "conversations.toolUses", call: (scope) => toolUses(scope, { botId: randomUUID(), ...anyWindow }) },
  { name: "leads.deliveredContacts", call: (scope) => deliveredContacts(scope, { botId: randomUUID(), ...anyWindow }) },
  { name: "leads.erasePerson", call: (scope) => eraseLeads(scope, []) },
  { name: "leads.exportPerson", call: (scope) => exportLeads(scope, []) },
  { name: "leads.findByConversations", call: (scope) => findByConversations(scope, []) },
  { name: "leads.findPerson", call: (scope) => findLeads(scope, { email: "guardian@example.test" }) },
  { name: "leads.getForm", call: (scope) => getForm(scope, randomUUID()) },
  { name: "leads.retentionImpact", call: (scope) => leadsRetentionImpact(scope, randomUUID(), 3) },
  // The placeholder bot does not exist, so the call ends in NotFoundError before the webhook is read or any request leaves.
  { name: "leads.testWebhook", call: (scope) => testWebhook(scope, randomUUID()) },
  { name: "models.botModelMetrics", call: (scope) => botModelMetrics(scope, { botId: `bot_${randomUUID()}`, month: "2026-01-01" }) },
  { name: "models.botSpendCap", call: (scope) => botSpendCap(scope, `bot_${randomUUID()}`) },
  { name: "models.cappedBots", call: (scope) => cappedBots(scope, [`bot_${randomUUID()}`]) },
  { name: "models.capStates", call: (scope) => capStates(scope, [`bot_${randomUUID()}`]) },
  { name: "models.clientAccount", call: (scope) => clientAccount(scope, `cli_${randomUUID()}`) },
  { name: "models.clientAccounts", call: (scope) => clientAccounts(scope, [`cli_${randomUUID()}`]) },
  // An empty name fails its validation after the scope check, so nothing is written and no job is queued, with or without a management key.
  { name: "models.provisionClientAccount", call: (scope) => provisionClientAccount(scope, { clientId: `cli_${randomUUID()}`, clientName: "" }) },
  // A day without a client fails its validation after the scope check, so no job is queued.
  { name: "models.reconcileNow", call: (scope) => reconcileNow(scope, { day: "2026-01-01" }) },
  // The placeholder client has no account, so the call ends as a no-op before any request leaves.
  { name: "models.setClientKeyEnabled", call: (scope) => setClientKeyEnabled(scope, { clientId: `cli_${randomUUID()}`, enabled: false }) },
  { name: "models.spendAnomalies", call: (scope) => spendAnomalies(scope, { since: new Date().toISOString().slice(0, 10) }) },
  { name: "models.callsOfConversation", call: (scope) => callsOfConversation(scope, `cnv_${randomUUID()}`) },
  { name: "models.usageByConversation", call: (scope) => usageByConversation(scope, [`cnv_${randomUUID()}`]) },
  { name: "tools.getHttpTool", call: (scope) => getHttpTool(scope, randomUUID()) },
  { name: "tools.getMcpServer", call: (scope) => getMcpServer(scope, randomUUID()) },
  { name: "tools.listTools", call: (scope) => listTools(scope, randomUUID()) },
  // The placeholder server does not exist, so the call ends in NotFoundError before any request leaves.
  { name: "tools.refreshMcpServer", call: (scope) => refreshMcpServer(scope, randomUUID()) },
  // The placeholder tool does not exist, so the call ends in NotFoundError before any request leaves.
  { name: "tools.testHttpTool", call: (scope) => testHttpTool(scope, randomUUID(), {}) },
  { name: "tools.testMcpTool", call: (scope) => testMcpTool(scope, randomUUID(), "echo", {}) },
];

/** A client scope must get ForbiddenError from each call. Needs no database. */
export async function checkAdminOnlyReads(reads: readonly AdminOnlyRead[]): Promise<Violation[]> {
  const violations: Violation[] = [];
  for (const read of reads) {
    const result = await outcome(() => read.call({ kind: "client", userId: randomUUID(), clientId: randomUUID() }));
    if (result !== "error ForbiddenError") {
      violations.push({
        guardian: "scoped-reads",
        key: `${read.name} [not-forbidden]`,
        message: `${read.name}: a client scope gets ${result} instead of ForbiddenError`,
      });
    }
  }
  return violations;
}

/** An admin scope must not get ForbiddenError from any call. Needs the database. */
export async function checkAdminOnlyReadsAsAdmin(reads: readonly AdminOnlyRead[]): Promise<Violation[]> {
  const violations: Violation[] = [];
  for (const read of reads) {
    const result = await outcome(() => read.call({ kind: "admin", userId: randomUUID() }));
    if (result === "error ForbiddenError") {
      violations.push({
        guardian: "scoped-reads",
        key: `${read.name} [admin-forbidden]`,
        message: `${read.name}: an admin scope gets ForbiddenError`,
      });
    }
  }
  return violations;
}

/** Every scoped channel is checked above or listed below: the static half of guardian 5 (checkScopedRegistration). */
export const registeredReads = [...scopedReads, ...scopedLookups, ...adminOnlyReads].map((read) => read.name);

/** A test that proves a foreign id is refused: the file and the exact name of the `it`. The unit test checks it exists. */
const foreignAppearance = {
  file: "src/cores/appearances/appearances.int.test.ts",
  test: "cannot see, edit or change images of another client's appearance",
};
const foreignConversation = {
  file: "src/cores/conversations/panel.int.test.ts",
  test: "answers NotFoundError and deletes nothing for a malformed, unknown or another client's id",
};
const foreignCatalogue = {
  file: "src/cores/catalogue/catalogue.int.test.ts",
  test: "answers a client user of another client exactly as it answers a missing bot",
};
const foreignLead = {
  file: "src/cores/leads/leads.int.test.ts",
  test: "deletes a lead the scope can see, audits ids only, and answers a foreign or malformed id as not found",
};
const foreignResend = {
  file: "src/cores/leads/leads.int.test.ts",
  test: "answers another client's, an unknown and a malformed id as not found, and queues nothing",
};
const foreignKnowledge = {
  file: "src/cores/knowledge/knowledge.int.test.ts",
  test: "shows a bot of another client as a missing one, for every command and read",
};
export const citedTests = [foreignAppearance, foreignConversation, foreignCatalogue, foreignLead, foreignResend, foreignKnowledge];
const provedBy = ({ file, test }: { file: string; test: string }) => `proved by ${file} › "${test}"`;

/**
 * Channels that take a Scope without returning client data, each with its own reason. An exemption
 * returns nothing or only ids (the guardian reads the return type), so a command that hands back
 * data registers in adminOnlyReads instead. The three a client user may call, with an id, cite the
 * test that proves another client's id is NotFoundError and changes nothing.
 */
export const scopedExempt: Record<string, string> = {
  "alerts.deleteAlert": "admin-only (assertAdmin): deletes one alert; returns nothing",
  "alerts.revokeAlertKey": "admin-only (assertAdmin): revokes a client's alerts key; returns nothing",
  "ingest.revokeIngestKey": "admin-only (assertAdmin): revokes a client's ingest key; returns nothing",
  "analytics.setAnalyticsSettings": "admin-only (assertAdmin): sets the analysis model, its provider and the idle minutes; returns nothing",
  "access.disableUser": "admin-only (assertAdmin): blocks one client user and ends their sessions; returns nothing",
  "access.enableUser": "admin-only (assertAdmin): unblocks one client user; returns nothing",
  "access.revokeClientSessions": "admin-only (assertAdmin): ends every session of one client; returns nothing",
  "access.revokeMcpToken": "admin-only (assertAdmin): revokes one MCP token; returns nothing",
  "appearances.createAppearance": "admin-only (assertAdmin): creates an appearance for a bot; returns only its id",
  "appearances.setAppearanceImage": `a client user may change the images of its own appearance; another client's id is NotFoundError, ${provedBy(foreignAppearance)}; returns nothing`,
  "appearances.setDefaultBranding": "admin-only (assertAdmin): sets the instance's default Powered by; returns nothing",
  "billing.setClientPricing": "admin-only (assertAdmin): sets the monthly fee and the margin of one client, or the instance defaults with null; returns nothing",
  "billing.setInstanceBilling": "admin-only (assertAdmin): sets the instance's billing currency, OpenRouter commission, default fee and margin and tax display; returns nothing",
  "bots.createBot": "admin-only (assertAdmin): creates a bot for a client; returns only its id",
  "bots.setAdminStatus": "admin-only (assertAdmin): pauses or reactivates a bot; returns nothing",
  "bots.updateAgentConfig": "admin-only (assertAdmin): changes a bot's prompt and models; returns nothing",
  "bots.setBotLanguages": "admin-only (assertAdmin): sets a bot's visitor languages and default; returns nothing",
  "bots.setBotFeedbackEnabled": "admin-only (assertAdmin): toggles a bot's answer feedback setting and audits the field name; returns nothing",
  "catalogue.deleteRow": `a client user may delete rows of its own catalogue; another client's bot is NotFoundError and nothing is deleted, ${provedBy(foreignCatalogue)}; returns nothing`,
  "catalogue.setAgentEnabled": "admin-only (assertAdmin): switches the agent's use of the catalogue; returns nothing",
  "catalogue.updateColumns": `a client user may edit the columns of its own catalogue; another client's bot is NotFoundError, ${provedBy(foreignCatalogue)}; returns nothing`,
  "catalogue.upsertRow": `a client user may write rows of its own catalogue; another client's bot is NotFoundError, ${provedBy(foreignCatalogue)}; returns only the row's id`,
  "clients.archiveClient": "admin-only (assertAdmin): archives a client; returns nothing",
  "clients.createClient": "admin-only (assertAdmin): creates a client; returns only its id",
  "clients.renameClient": "admin-only (assertAdmin): renames a client; returns nothing",
  "clients.restoreClient": "admin-only (assertAdmin): restores an archived client; returns nothing",
  "conversations.setRetention": "admin-only (assertAdmin): sets how long a bot's conversations are kept; returns nothing",
  "conversations.deleteConversation": `a client user may delete its own conversations; another client's id is NotFoundError and nothing is deleted, ${provedBy(foreignConversation)}; returns nothing`,
  "infra.addProjectToken": "admin-only (assertAdmin): checks and stores a Railway project token pasted by the admin, encrypted, and queues the sync; returns nothing",
  "infra.connectRailway": "admin-only (assertAdmin): checks and stores the Railway token pasted by the admin, encrypted, and queues the sync; returns nothing",
  "infra.disconnectRailway": "admin-only (assertAdmin): deletes the Railway token; returns nothing",
  "infra.linkClient": "admin-only (assertAdmin): replaces the Railway projects and services of a client; returns nothing",
  "infra.refreshProjects": "admin-only (assertAdmin): reads the workspace's projects again into the cache; returns nothing",
  "infra.removeProjectToken": "admin-only (assertAdmin): deletes a Railway project token and its cached project; returns nothing",
  "infra.replaceProjectToken": "admin-only (assertAdmin): replaces the Railway token of one project; returns nothing",
  "infra.setClientSource": "admin-only (assertAdmin): sets a client's infrastructure source, Railway or a manual amount; returns nothing",
  "infra.setPrice": "admin-only (assertAdmin): sets a Railway usage price from a date; returns nothing",
  "infra.syncNow": "admin-only (assertAdmin): queues the Railway sync; returns nothing",
  "instance.removePanelLogo": "admin-only (assertAdmin): removes the panel logo; returns nothing",
  "instance.setPanelLogo": "admin-only (assertAdmin): sets the panel logo; returns nothing",
  "instance.updateSettings": "admin-only (assertAdmin): changes the instance settings; returns nothing",
  "knowledge.addFile": `a client user may add files to its own bots; another client's bot is NotFoundError and nothing is stored or queued, ${provedBy(foreignKnowledge)}; returns only the document's id`,
  "knowledge.addText": `a client user may add text to its own bots; another client's bot is NotFoundError and nothing is stored or queued, ${provedBy(foreignKnowledge)}; returns only the document's id`,
  "knowledge.deleteDocument": `a client user may delete documents of its own bots; another client's id is NotFoundError and nothing is deleted, ${provedBy(foreignKnowledge)}; returns nothing`,
  "knowledge.retryDocument": `a client user may retry failed documents of its own bots; another client's id is NotFoundError and nothing is queued or changed, ${provedBy(foreignKnowledge)}; returns nothing`,
  "knowledge.setAgentEnabled": "admin-only (assertAdmin): switches the agent's use of the knowledge; returns nothing",
  "knowledge.setRerankSettings": "admin-only (assertAdmin): switches a bot's reranker and sets its model and provider; returns nothing",
  "leads.resendLead": `a client user may resend its own failed leads; another client's id is NotFoundError and nothing is changed or queued, ${provedBy(foreignResend)}; returns nothing`,
  "leads.defineForm": "admin-only (assertAdmin): turns the contact form on or off and sets its fields; returns nothing",
  "leads.deleteLead": `a client user may delete its own leads; another client's id is NotFoundError and nothing is deleted, ${provedBy(foreignLead)}; returns nothing`,
  "leads.setRetention": "admin-only (assertAdmin): sets how long a bot's contacts are kept; returns nothing",
  "leads.setWebhook": "admin-only (assertAdmin): sets the webhook's URL, headers and switch; returns nothing",
  "models.setBotSpendCap": "admin-only (assertAdmin): sets or removes the monthly spend cap of a bot; returns nothing",
  "models.setManualKey": "admin-only (assertAdmin): checks and stores the OpenRouter key pasted for a client, encrypted; returns nothing",
  "tools.deleteHttpTool": "admin-only (assertAdmin): deletes a webhook tool; returns nothing",
  "tools.deleteMcpServer": "admin-only (assertAdmin): deletes an MCP server and its cached tools; returns nothing",
  "tools.setMcpToolOptions": "admin-only (assertAdmin): sets what is allowed of one cached MCP tool; returns nothing",
  "tools.upsertHttpTool": "admin-only (assertAdmin): creates or updates a webhook tool of a bot; returns only its id",
  "tools.upsertMcpServer": "admin-only (assertAdmin): creates or updates an MCP server of a bot; returns only its id",
};

/** Result or error kind of a read, comparable as a string. */
async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    return `result ${JSON.stringify(await run())}`;
  } catch (error) {
    return `error ${error instanceof Error ? error.name : typeof error}`;
  }
}

/** Best effort: opaque cursors are often base64url JSON, which can carry ids. */
function decodeCursor(cursor: string | null): unknown {
  if (cursor === null) return null;
  try {
    return JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return cursor;
  }
}

const idKey = /^(id|.*Id|.*_id)$/;

/**
 * Foreign ids and markers anywhere in a value. Ids match whole values: strings
 * anywhere, numbers only under id-like keys (a count of 3 is not row 3).
 * Markers and the other client's id match inside any string.
 */
function findForeign(value: unknown, foreign: { ids: readonly (string | number)[]; markers: readonly string[] }): string[] {
  const found = new Set<string>();
  const visit = (node: unknown, key: string | undefined) => {
    if (typeof node === "string") {
      if (foreign.ids.some((id) => String(id) === node)) found.add(node);
      for (const marker of foreign.markers) if (node.includes(marker)) found.add(marker);
    } else if (typeof node === "number" || typeof node === "bigint") {
      if (key !== undefined && idKey.test(key) && foreign.ids.some((id) => String(id) === String(node))) found.add(String(node));
    } else if (Array.isArray(node)) {
      for (const item of node) visit(item, key);
    } else if (node !== null && typeof node === "object") {
      for (const [child, item] of Object.entries(node)) visit(item, child);
    }
  };
  visit(value, undefined);
  return [...found];
}