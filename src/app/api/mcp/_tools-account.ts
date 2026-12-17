import { z } from "zod";

import { countUsers, type McpAccess } from "@/cores/access";
import { appearancesOfBots } from "@/cores/appearances";
import { breakdown, clientBreakdown } from "@/cores/billing";
import { botsOfClients, listBots } from "@/cores/bots";
import { listClients } from "@/cores/clients";
import { capStates, spendAnomalies } from "@/cores/models";
import { publicStatus } from "@/cores/publication";
import { botMetrics, clientMetrics } from "@/crosscut/metrics";
import { listEvents } from "@/platform/events";

import { cutLists, fittedPage } from "./_output";
import {
  projectAnomaly,
  projectBot,
  projectBreakdown,
  projectClient,
  projectClientBreakdown,
  yearMonth,
  projectEvent,
  projectFigures,
  projectInsights,
  projectFeedback,
  projectTimeSaved,
} from "./_projection";
import { id, instant, month, monthStart, pageInput, type Register } from "./_tool";

/** Appearances named per bot; `moreAppearances` says there are others. */
const APPEARANCES_PER_BOT = 20;
/** `models.spendAnomalies` reads no further back, and returns at most this many, over all clients and days. */
const ANOMALY_DAYS = 90;
const ANOMALY_LIMIT = 200;

/** The tools about the agency's own data: the same with and without personal data. */
export function accountTools(register: Register, { scope }: McpAccess): void {
  register(
    "list_clients",
    "Clients with how many bots and users each has and what its current month costs so far (decimal text in the given currency).",
    z.strictObject({ status: z.enum(["active", "archived", "all"]).default("active"), search: z.string().max(120).optional(), ...pageInput }),
    ({ status, search, cursor, limit }) =>
      fittedPage(limit, async (size) => {
        const page = await listClients(scope, { status, search, cursor, limit: size });
        const clientIds = page.items.map((client) => client.id);
        if (clientIds.length === 0) return { ...page, items: [] };
        const [money, bots, users] = await Promise.all([
          breakdown(scope, { month: monthStart(undefined), clientIds }),
          botsOfClients(scope, { clientIds, perClient: 1 }),
          countUsers(scope, { clientIds }),
        ]);
        const monthOf = new Map(money.clients.map((entry) => [entry.clientId, entry]));
        const items = page.items.map((client) =>
          projectClient(client, monthOf.get(client.id), { bots: bots[client.id]?.total ?? 0, users: users[client.id] ?? 0 }),
        );
        return { ...page, items };
      }),
  );

  register(
    "list_bots",
    "Bots with their appearances, what visitors see now (publicState; null without an appearance) and whether the spend cap is near or reached. Never the prompt.",
    z.strictObject({ clientId: id.optional(), status: z.enum(["active", "paused", "all"]).default("all"), search: z.string().max(120).optional(), ...pageInput }),
    ({ clientId, status, search, cursor, limit }) =>
      fittedPage(limit, async (size) => {
        const page = await listBots(scope, { clientId, status, search, cursor, limit: size });
        const botIds = page.items.map((bot) => bot.id);
        const [appearances, caps] = await Promise.all([
          appearancesOfBots(scope, { botIds, perBot: APPEARANCES_PER_BOT + 1 }),
          capStates(scope, botIds),
        ]);
        const items = await Promise.all(
          page.items.map(async (bot) => {
            const own = appearances[bot.id] ?? [];
            // Availability is the bot's and its client's: any of its appearances answers the same.
            const first = own[0];
            // Not purely a read: through `models.checkBudget` it may record the month's near or reached spend-cap event
            // and mark it in `mdl_bot_caps`, as a visit to the widget does. Kept because the design composes
            // `publicStatus`, so that this is exactly what visitors see.
            const state = first ? (await publicStatus({ appearanceId: first.id, language: "en" })).state : null;
            const named = own.slice(0, APPEARANCES_PER_BOT);
            return projectBot(bot, named, state, caps.get(bot.id) ?? null, own.length > named.length);
          }),
        );
        return { ...page, items };
      }),
  );

  register(
    "get_spend",
    "The cost of a UTC month, of every billed client or of one (with its split by bot, model and purpose), and the unusual spend detected in it (last 90 days only). anomaliesIncomplete: true means there were too many to read them all, so some of this month or client may be missing. An estimate until the month is closed.",
    z.strictObject({ month, clientId: id.optional() }),
    async ({ month: asked, clientId }) => {
      const first = monthStart(asked);
      const oldest = new Date(Date.now() - ANOMALY_DAYS * 86_400_000).toISOString().slice(0, 10);
      const money = clientId
        ? projectClientBreakdown(await clientBreakdown(scope, { clientId, month: first }))
        : projectBreakdown(await breakdown(scope, { month: first }));
      const read = await spendAnomalies(scope, { since: first > oldest ? first : oldest });
      const anomalies = read
        .filter((anomaly) => anomaly.day.startsWith(first.slice(0, 7)) && (!clientId || anomaly.clientId === clientId))
        .map(projectAnomaly);
      // The month and the client are filtered here, after the core's cap: a full read may have left some of them out.
      const output = { ...money, anomalies, anomaliesIncomplete: read.length >= ANOMALY_LIMIT };
      return "clients" in output
        ? cutLists(output, ["clients", "anomalies"])
        : cutLists(output, ["anomalies", "months", "byModel", "byBot"]);
    },
  );

  register(
    "get_metrics",
    "Conversations, messages, contacts, tokens, the counts of the conversation analyses, the visitor ratings of assistant answers (feedback) and the minutes of work that the bots' webhooks reported as saved (timeSavedMinutes, an estimate) of a client or a bot in a UTC month. Pass exactly one of clientId and botId.",
    z
      .strictObject({ clientId: id.optional(), botId: id.optional(), month })
      .refine((input) => (input.clientId === undefined) !== (input.botId === undefined), "Pass exactly one of clientId and botId"),
    async ({ clientId, botId, month: asked }) => {
      const first = monthStart(asked);
      // A bot's metrics have no split by bot.
      const { byBot, ...metrics } = clientId
        ? await clientMetrics(scope, { clientId, month: first })
        : { ...(await botMetrics(scope, { botId: botId!, month: first })), byBot: {} };
      return cutLists(
        {
          month: yearMonth(metrics.month),
          totals: projectFigures(metrics.totals),
          ...projectTimeSaved(metrics),
          feedback: projectFeedback(metrics),
          insights: projectInsights(metrics.insights),
          byBot: Object.entries(byBot).map(([key, figures]) => ({ botId: key, ...projectFigures(figures) })),
          // An empty id holds the tokens of the calls that have no appearance.
          byAppearance: Object.entries(metrics.byAppearance).map(([key, figures]) => ({ appearanceId: key, ...projectFigures(figures) })),
        },
        ["byAppearance", "byBot"],
      );
    },
  );

  register(
    "list_events",
    "The instance's operational events (errors, warnings), newest first: ids, codes and numbers.",
    z.strictObject({
      level: z.enum(["info", "warn", "error"]).optional(),
      codePrefix: z
        .string()
        .regex(/^[a-z][a-z0-9_]{0,31}$/)
        .optional()
        .describe("The part of a code before its first dot, such as models or tools"),
      clientId: id.optional(),
      from: instant.optional().describe("Included"),
      to: instant.optional().describe("Excluded"),
      ...pageInput,
    }),
    ({ level, codePrefix, clientId, from, to, cursor, limit }) =>
      fittedPage(limit, async (size) => {
        const page = await listEvents({
          level,
          codePrefix,
          clientId,
          from: from === undefined ? undefined : new Date(from),
          to: to === undefined ? undefined : new Date(to),
          cursor,
          limit: size,
        });
        return { ...page, items: page.items.map(projectEvent) };
      }),
  );
}
