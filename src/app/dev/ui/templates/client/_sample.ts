// Sample data of the client detail template page. Fictional names only
// ("(muestra)", @example.com); dates preformatted as the platform i18n would.
import { ALERT_EXAMPLE, ALERTS_GUIDE_URL } from "@/app/(panel)/clients/[id]/_alerts";
import { INGEST_GUIDE_URL } from "@/app/(panel)/clients/[id]/_ingest";
import type { ClientAccount } from "@/cores/models";
import type { AlertsTabProps } from "@/ui/templates/client/AlertsTab";
import type { IngestTabProps } from "@/ui/templates/client/IngestTab";
import type { ClientBotRow, ClientUserRow } from "@/ui/templates/client/ClientDetailTemplate";
import type { ClosedMonth } from "@/ui/templates/client/SpendMonths";
import type { SpendMonthView } from "@/ui/templates/client/SpendBreakdown";
import type { SpendSplit } from "@/ui/templates/client/SpendSplits";
import type { SpendSourceView } from "@/ui/templates/client/SpendSource";
import type { SpendTabProps } from "@/ui/templates/client/SpendTab";
import type { RailwayProjectOption } from "@/ui/templates/client/spend";

import type { Lang } from "../../_copy";
import { euro, sample } from "../../_sample";
import { withoutInfraSource } from "../clients/_billing-sample";
import type { AlertsState, IngestState, SpendState } from "./_copy";

export const client = { name: sample.client.name, coat: sample.client.coat };

export function users(): ClientUserRow[] {
  return [
    { id: "marta", name: "Marta (muestra)", email: "marta@example.com", status: "active" },
    { id: "jon", name: "Jon (muestra)", email: "jon@example.com", status: "temporary" },
    { id: "lucia", name: "Lucía (muestra)", email: "lucia@example.com", status: "disabled" },
  ];
}

export const bots: ClientBotRow[] = [
  {
    id: "faro",
    name: sample.bot,
    href: "/dev/ui/templates/bot",
    status: "active",
    appearances: sample.appearances.map((a) => ({ id: a.name, name: a.name, coat: a.coat })),
  },
];

/** Shown once, right after the user is created. Not a real secret. */
export const oneTime = { email: "jon@example.com", password: "faro-7Kq9-tz42" }; // gitleaks:allow (sample)

/** The Alerts tab, as `alertKeyStatus` reads the key (never the key) and preformatted per language. */
export function alertsSample(lang: Lang, state: AlertsState): Omit<AlertsTabProps, "texts" | "actions"> {
  const dates = lang === "es" ? { created: "8 dic 2026", received: "hace 12 min", revoked: "8 dic 2026" } : { created: "8 Dec 2026", received: "12 min ago", revoked: "8 Dec 2026" };
  const prefix = "bcalr_q7Tz2m";
  return {
    endpoint: "https://chat.example.com/api/alerts",
    alertKey:
      state === "alerts-none"
        ? null
        : state === "alerts-revoked"
          ? { status: "revoked", prefix, created: dates.created, lastReceived: dates.received, revoked: dates.revoked }
          : { status: "active", prefix, created: dates.created, lastReceived: state === "alerts-created" ? null : dates.received, revoked: null },
    clientActive: true,
    example: ALERT_EXAMPLE,
    guideHref: ALERTS_GUIDE_URL,
    // Shown once, right after creating it. Not a real key.
    newKey: state === "alerts-created" ? "bcalr_q7Tz2mMuestraNoEsUnaClaveReal000000000000" : undefined, // gitleaks:allow (sample)
  };
}

/** The API tab, as `ingestKeyStatus` reads the key (never the key) and preformatted per language. */
export function ingestSample(lang: Lang, state: IngestState): Omit<IngestTabProps, "texts" | "actions"> {
  const dates = lang === "es" ? { created: "8 dic 2026", lastUsed: "hace 12 min", revoked: "8 dic 2026" } : { created: "8 Dec 2026", lastUsed: "12 min ago", revoked: "8 Dec 2026" };
  const prefix = "bcing_q7Tz2m";
  return {
    documentsEndpoint: "https://chat.example.com/api/ingest/documents",
    catalogueEndpoint: "https://chat.example.com/api/ingest/catalogue",
    ingestKey:
      state === "ingest-none"
        ? null
        : state === "ingest-revoked"
          ? { status: "revoked", prefix, created: dates.created, lastUsed: dates.lastUsed, revoked: dates.revoked }
          : { status: "active", prefix, created: dates.created, lastUsed: state === "ingest-created" ? null : dates.lastUsed, revoked: null },
    clientActive: true,
    guideHref: INGEST_GUIDE_URL,
    // Shown once, right after creating it. Not a real key.
    newKey: state === "ingest-created" ? "bcing_q7Tz2mMuestraNoEsUnaClaveReal000000000000" : undefined, // gitleaks:allow (sample)
  };
}

const account = { workspaceId: "ws_8Hk2q", workspaceSlug: "bc-ciclos-alameda", keyLabel: "sk-or-v1-3f2...a9c", lastErrorCode: null, updatedAt: null, managementAvailable: true };

/** The OpenRouter card in each of its states, as `clientAccount` reads it: never a key, only its obfuscated label. */
export const accounts = {
  "or-pending": { ...account, source: "managed", status: "pending", workspaceId: null, keyLabel: null },
  "or-ready": { ...account, source: "managed", status: "ready" },
  "or-failed": { ...account, source: "managed", status: "failed", workspaceId: null, keyLabel: null, lastErrorCode: "workspace_forbidden" },
  "or-enable-failed": { ...account, source: "managed", status: "disabled", lastErrorCode: "enable_failed" },
  "or-disabled": { ...account, source: "managed", status: "disabled" },
  "or-manual": { ...account, source: "manual", status: "ready", workspaceSlug: null, workspaceId: null, keyLabel: "sk-or-v1-b71...04e" },
  "or-instance": { ...account, source: "instance", status: null, workspaceId: null, workspaceSlug: null, keyLabel: null, managementAvailable: false },
} as const satisfies Record<string, ClientAccount>;

// ---- Gasto tab. Ciclos Alameda, December 2026, day 8 of 31 (the canonical amounts of the money sample) ----

const T = {
  es: {
    months: { "2026-12": "diciembre de 2026", "2026-11": "noviembre de 2026", "2026-10": "octubre de 2026", "2026-09": "septiembre de 2026" },
    closed: { "2026-11": "3 dic 2026", "2026-10": "3 nov 2026", "2026-09": "3 oct 2026" },
    progress: "día 8 de 31",
    fresh: { openrouter: "7 dic", railway: "hace 12 min", railwayOld: "hace 3 días", fx: "7 dic" },
    rates: { commission: "5,5 %", margin: "20 %" },
    defaults: { fee: "80,00 €", margin: "15 %" },
    refreshed: "hace 3 min",
    lastGood: "Último dato bueno: total hasta hoy de 104,36 € a las 09:10 del 8 dic.",
    chat: "Chat",
    analytics: "Analítica",
    embeddings: "Embeddings",
  },
  en: {
    months: { "2026-12": "December 2026", "2026-11": "November 2026", "2026-10": "October 2026", "2026-09": "September 2026" },
    closed: { "2026-11": "3 Dec 2026", "2026-10": "3 Nov 2026", "2026-09": "3 Oct 2026" },
    progress: "day 8 of 31",
    fresh: { openrouter: "7 Dec", railway: "12 min ago", railwayOld: "3 days ago", fx: "7 Dec" },
    rates: { commission: "5.5%", margin: "20%" },
    defaults: { fee: "€80.00", margin: "15%" },
    refreshed: "3 min ago",
    lastGood: "Last good data: total to date of €104.36 at 09:10 on 8 Dec.",
    chat: "Chat",
    analytics: "Analytics",
    embeddings: "Embeddings",
  },
} as const;

const MODELS = { deepseek: "deepseek/deepseek-v4.1-flash-1017", qwen: "qwen/qwen4-35b-a3b", embedding: "openai/text-embedding-3-small" } as const;

type Money = (n: number) => string;

const withoutAmounts = (rows: SpendSplit["rows"]) => rows.map((r) => ({ ...r, amount: null }));

function decemberSplits(e: Money, lang: Lang): { byBot: SpendSplit; byModel: SpendSplit; byPurpose: SpendSplit } {
  const t = T[lang];
  return {
    byBot: { rows: [{ id: "faro", label: sample.bot, amount: e(2.11) }], unattributed: null, total: e(2.11) },
    byModel: {
      rows: [
        { id: "deepseek", label: MODELS.deepseek, amount: e(1.85) },
        { id: "qwen", label: MODELS.qwen, amount: e(0.19) },
        { id: "embedding", label: MODELS.embedding, amount: e(0.07) },
      ],
      unattributed: null,
      total: e(2.11),
    },
    byPurpose: {
      rows: [
        { id: "chat", label: t.chat, amount: e(1.92) },
        { id: "analytics", label: t.analytics, amount: e(0.12) },
        { id: "embeddings", label: t.embeddings, amount: e(0.07) },
      ],
      unattributed: null,
      total: e(2.11),
    },
  };
}

function novemberSplits(e: Money, lang: Lang) {
  const t = T[lang];
  return {
    byBot: { rows: [{ id: "faro", label: sample.bot, amount: e(3.98) }], unattributed: null, total: e(3.98) },
    // 0,24 € of the real figure had no estimate to be split by: it is shown as unattributed.
    byModel: {
      rows: [
        { id: "deepseek", label: MODELS.deepseek, amount: e(3.4) },
        { id: "qwen", label: MODELS.qwen, amount: e(0.25) },
        { id: "embedding", label: MODELS.embedding, amount: e(0.09) },
      ],
      unattributed: e(0.24),
      total: e(3.98),
    },
    byPurpose: {
      rows: [
        { id: "chat", label: t.chat, amount: e(3.6) },
        { id: "analytics", label: t.analytics, amount: e(0.25) },
        { id: "embeddings", label: t.embeddings, amount: e(0.13) },
      ],
      unattributed: null,
      total: e(3.98),
    },
  };
}

/** The Railway projects as cached: "whole" has the client's project linked, "services" two single services, "none" nothing. */
function railwayProjects(own: "whole" | "services" | "none"): RailwayProjectOption[] {
  const me = { clientName: sample.client.name, own: true };
  const orbe = { clientName: "Talleres Orbe (muestra)", own: false };
  const ribera = { clientName: "Panadería Ribera (muestra)", own: false };
  return [
    {
      id: "p-alameda",
      name: "ciclos-alameda-prod",
      link: own === "whole" ? me : null,
      services: [
        { id: "web", name: "web", link: null },
        { id: "worker", name: "worker", link: null },
      ],
    },
    {
      id: "p-shared",
      name: "herramientas-compartidas",
      link: null,
      services: [
        { id: "citas", name: "api-citas", link: orbe },
        { id: "avisos", name: "cron-avisos", link: own === "services" ? me : null },
        { id: "mailer", name: "mailer", link: own === "services" ? me : null },
      ],
    },
    { id: "p-ribera", name: "panaderia-ribera", link: ribera, services: [{ id: "web", name: "web", link: null }] },
  ];
}

/** Everything the Gasto tab takes but its texts and actions, in each of the gallery's states. */
export function spendSample(
  lang: Lang,
  state: SpendState,
  hrefs: { retry: string; action: string; settings: string; hidden: Record<string, string> },
): Omit<SpendTabProps, "texts" | "actions"> {
  const t = T[lang];
  const e: Money = (n) => euro(lang, n);
  const monthValue = state === "spend-closed" || state === "spend-provisional" ? "2026-11" : "2026-12";

  const december: SpendMonthView = {
    period: { status: "open", label: t.months["2026-12"], progress: t.progress, closedAt: null, revision: null },
    lines: { fee: e(100), infra: e(1.4), ai: e(2.11), commission: e(0.12), margin: e(0.73) },
    total: e(104.36),
    forecast: e(108.41),
    rates: t.rates,
    // Today is never reconciled: OpenRouter only publishes complete UTC days.
    flags: { estimatedDays: 1, instanceKey: false, noInfraSource: false, noFx: false, defaultFee: false },
    freshness: { openrouter: t.fresh.openrouter, railway: t.fresh.railway, fx: t.fresh.fx },
  };
  const november: SpendMonthView = {
    closeNow: state === "spend-provisional" ? "2026-11" : null,
    period: {
      status: state === "spend-provisional" ? "provisional" : "closed",
      label: t.months["2026-11"],
      progress: null,
      closedAt: state === "spend-provisional" ? null : t.closed["2026-11"],
      revision: state === "spend-provisional" ? null : 2,
    },
    lines: { fee: e(100), infra: e(6.2), ai: e(3.98), commission: e(0.22), margin: e(2.08) },
    total: e(112.48),
    forecast: null,
    rates: t.rates,
    flags: { estimatedDays: 0, instanceKey: false, noInfraSource: false, noFx: false, defaultFee: false },
    freshness: { openrouter: t.fresh.openrouter, railway: t.fresh.railway, fx: t.fresh.fx },
  };

  let view = december;
  let splits = decemberSplits(e, lang);
  switch (state) {
    case "spend-closed":
    case "spend-provisional":
      view = november;
      splits = novemberSplits(e, lang);
      break;
    case "spend-no-source": {
      // No source: infra is a dash with its mark, not a zero. The rest comes from the rule of the clients list.
      const without = withoutInfraSource("alameda");
      view = {
        ...december,
        lines: { ...december.lines, infra: null, margin: e(without.margin) },
        total: e(without.total),
        forecast: e(without.forecast),
        flags: { ...december.flags, noInfraSource: true },
        freshness: { ...december.freshness, railway: null },
      };
      break;
    }
    case "spend-manual":
      view = { ...december, freshness: { ...december.freshness, railway: null } };
      break;
    case "spend-railway-off":
      view = { ...december, freshness: { ...december.freshness, railway: t.fresh.railwayOld } };
      break;
    case "spend-no-fx": {
      // Without an ECB rate AI and infra cannot be converted: nothing is invented, so neither the total nor the
      // forecast is shown (the same rule as the clients list and the client's home); the fee is.
      view = {
        ...december,
        lines: { fee: e(100), infra: null, ai: null, commission: null, margin: null },
        total: null,
        forecast: null,
        flags: { ...december.flags, noFx: true },
        freshness: { ...december.freshness, fx: null },
      };
      splits = {
        byBot: { rows: withoutAmounts(splits.byBot.rows), unattributed: null, total: null },
        byModel: { rows: withoutAmounts(splits.byModel.rows), unattributed: null, total: null },
        byPurpose: { rows: withoutAmounts(splits.byPurpose.rows), unattributed: null, total: null },
      };
      break;
    }
    case "spend-empty": {
      // A client created today with the instance defaults and nothing spent yet.
      const empty: SpendSplit = { rows: [], unattributed: null, total: e(0) };
      view = {
        ...december,
        lines: { fee: e(80), infra: null, ai: e(0), commission: e(0), margin: e(0) },
        total: e(80),
        forecast: e(80),
        flags: { estimatedDays: 0, instanceKey: true, noInfraSource: true, noFx: false, defaultFee: true },
        freshness: { openrouter: null, railway: null, fx: t.fresh.fx },
      };
      splits = { byBot: empty, byModel: empty, byPurpose: empty };
      break;
    }
    default:
  }

  const closes: ClosedMonth[] =
    state === "spend-empty"
      ? []
      : [
          state === "spend-provisional"
            ? { id: "2026-11", label: t.months["2026-11"], total: e(112.48), status: "provisional", closedAt: null, revision: null }
            : { id: "2026-11", label: t.months["2026-11"], total: e(112.48), status: "closed", closedAt: t.closed["2026-11"], revision: 2 },
          { id: "2026-10", label: t.months["2026-10"], total: e(109.9), status: "closed", closedAt: t.closed["2026-10"], revision: 1 },
          { id: "2026-09", label: t.months["2026-09"], total: e(106.15), status: "closed", closedAt: t.closed["2026-09"], revision: 1 },
        ];

  const block: SpendTabProps["block"] =
    state === "spend-loading"
      ? { status: "loading" }
      : state === "spend-error"
        ? { status: "error", lastGood: t.lastGood, retryHref: hrefs.retry }
        : { status: "ready", view, splits, closes };

  const sourceKind: SpendSourceView["kind"] =
    state === "spend-manual" ? "manual" : state === "spend-no-source" || state === "spend-empty" ? "none" : "railway";
  const source: SpendSourceView = {
    kind: sourceKind,
    railway:
      state === "spend-railway-off"
        ? { status: "disconnected", settingsHref: hrefs.settings, refreshedAt: null, projects: [] }
        : {
            status: "connected",
            settingsHref: hrefs.settings,
            refreshedAt: t.refreshed,
            projects: railwayProjects(state === "spend-railway" ? "services" : sourceKind === "railway" ? "whole" : "none"),
          },
    manual: { amount: sourceKind === "manual" ? "1.40" : "", currency: "EUR" },
  };

  const own = state !== "spend-empty";
  return {
    month: {
      value: monthValue,
      label: t.months[monthValue],
      options: (Object.keys(t.months) as Array<keyof typeof t.months>).map((value) => ({ value, label: t.months[value] })),
      action: hrefs.action,
      hidden: hrefs.hidden,
    },
    block,
    pricing: {
      currency: "EUR",
      fee: { value: own ? "100.00" : "", defaultLabel: t.defaults.fee },
      margin: { value: own ? "20" : "", defaultLabel: t.defaults.margin },
    },
    source,
  };
}
