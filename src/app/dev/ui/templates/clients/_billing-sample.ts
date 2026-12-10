// Sample data of the money view of the clients page: December 2026, day 8 of 31, EUR, OpenRouter commission 5.5 %.
// The figures come from the formula of ADR 0013 (each component rounded to 2 decimals, the total the sum of those),
// computed here from the inputs so the table, the strip and the total row always agree.
import type { ClientMark, ClientMoney, ClientsBilling } from "@/ui/templates/clients/ClientsBilling";

import type { Lang } from "../../_copy";
import { count, euro } from "../../_sample";
import { billingCopy } from "./_billing-copy";
import type { ClientsState } from "./_copy";

const COMMISSION = 0.055;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

type Base = { id: string; bots: number; conversations: number; fee: number; infra: number; ai: number; marginPct: number; errors: number; forecast: number };

/** Inputs per client. `forecast` is the prediction to the 31st (the forecast is not computed here). */
const base: Base[] = [
  { id: "alameda", bots: 1, conversations: 16, fee: 100, infra: 1.4, ai: 2.11, marginPct: 20, errors: 0, forecast: 108.41 },
  { id: "ribera", bots: 2, conversations: 38, fee: 60, infra: 0.62, ai: 0.31, marginPct: 15, errors: 3, forecast: 63.7 },
  { id: "sol", bots: 1, conversations: 22, fee: 80, infra: 2.35, ai: 3.12, marginPct: 25, errors: 0, forecast: 94.2 },
  { id: "orbe", bots: 3, conversations: 7, fee: 120, infra: 3.05, ai: 2.86, marginPct: 20, errors: 0, forecast: 136.1 },
];

/** The components of one client; an `infra` of null counts as nothing in the total (it is shown as a dash). */
function figures(b: Base, infra: number | null) {
  const commission = b.ai * COMMISSION;
  const margin = ((infra ?? 0) + b.ai + commission) * (b.marginPct / 100);
  const total = b.fee + round2(infra ?? 0) + round2(b.ai) + round2(commission) + round2(margin);
  return { margin: round2(margin), total: round2(total) };
}

/** A forecast to the 31st loses the infrastructure's share, as the total does, when the client has no source for it. */
const forecastOf = (b: Base, infra: number | null) => round2(b.forecast - (figures(b, b.infra).total - figures(b, infra).total));

/** One client's figures with no infrastructure source: the margin, the total and the forecast, by the same rule as the list. */
export function withoutInfraSource(id: string) {
  const b = base.find((x) => x.id === id)!;
  return { ...figures(b, null), forecast: forecastOf(b, null) };
}

/** The states of the page that carry the money view; the others show the plain list. */
export const BILLING_STATES = [
  "billing",
  "billing-errors",
  "billing-uncapped",
  "billing-loading",
  "billing-empty",
  "billing-error",
  "billing-no-rate",
  "billing-railway",
  "billing-unreconciled",
  "billing-marks",
] as const satisfies readonly ClientsState[];
export type BillingState = (typeof BILLING_STATES)[number];
export const isBilling = (state: string): state is BillingState => (BILLING_STATES as readonly string[]).includes(state);

/** Marks per state, by client id. */
const MARKS: Partial<Record<BillingState, Record<string, ClientMark[]>>> = {
  "billing-unreconciled": { sol: ["unreconciled"], orbe: ["unreconciled"] },
  "billing-marks": { orbe: ["no-source"], sol: ["unreconciled"], ribera: ["instance-key"] },
  "billing-no-rate": { alameda: ["no-rate"], ribera: ["no-rate"], sol: ["no-rate"], orbe: ["no-rate"] },
};

export function moneyById(lang: Lang, state: BillingState): Record<string, ClientMoney> {
  const c = billingCopy[lang];
  const noRate = state === "billing-no-rate";
  return Object.fromEntries(
    base.map((b) => {
      const marks = MARKS[state]?.[b.id] ?? [];
      const noSource = marks.includes("no-source");
      const infra = noSource || noRate ? null : b.infra;
      const f = figures(b, infra);
      const money: ClientMoney = {
        conversations: count(lang, b.conversations),
        fee: euro(lang, b.fee),
        infra: infra === null ? null : euro(lang, infra),
        ai: noRate ? null : euro(lang, b.ai),
        margin: c.percent(b.marginPct),
        today: noRate ? null : euro(lang, f.total),
        // A missing infra source takes its share out of the forecast too.
        forecast: noRate ? null : euro(lang, forecastOf(b, infra)),
        errors: { count: b.errors, text: b.errors > 0 ? c.errors(b.errors) : "0" },
        marks,
      };
      return [b.id, money];
    }),
  );
}

export function billingFor(lang: Lang, state: BillingState, href: { retry: string; settings: string }): ClientsBilling {
  const c = billingCopy[lang];
  const k = c.kpis;
  const noRate = state === "billing-no-rate";
  const loading = state === "billing-loading";
  const rows = base.map((b) => {
    const noSource = MARKS[state]?.[b.id]?.includes("no-source") ?? false;
    const infra = noSource || noRate ? null : b.infra;
    return { b, infra, ...figures(b, infra), forecast: forecastOf(b, infra) };
  });
  const sum = (pick: (r: (typeof rows)[number]) => number) => round2(rows.reduce((s, r) => s + pick(r), 0));
  const fee = sum((r) => r.b.fee);
  const infra = sum((r) => r.infra ?? 0);
  const ai = sum((r) => r.b.ai);
  const today = sum((r) => r.total);
  const forecast = sum((r) => r.forecast);
  const margin = sum((r) => r.margin);
  const conversations = rows.reduce((s, r) => s + r.b.conversations, 0);
  const botsTotal = rows.reduce((s, r) => s + r.b.bots, 0);
  const errors = rows.reduce((s, r) => s + r.b.errors, 0);

  const dash = "—";
  const kpis: ClientsBilling["kpis"] = {
    title: k.title,
    meta: k.meta,
    loading,
    items: [
      {
        label: k.labels[0],
        value: noRate ? dash : euro(lang, today),
        delta: noRate ? k.noRate : k.toDate(euro(lang, fee), euro(lang, today - fee)),
      },
      { label: k.labels[1], value: noRate ? dash : euro(lang, forecast), delta: noRate ? k.noRate : k.forecast },
      { label: k.labels[2], value: noRate ? dash : euro(lang, infra + ai), delta: noRate ? k.noRate : k.margin(euro(lang, margin)) },
      { label: k.labels[3], value: count(lang, conversations), delta: k.bots(botsTotal) },
    ],
    error: state === "billing-error" ? { text: k.error, retry: k.retry, retryHref: href.retry } : undefined,
  };

  const notices: ClientsBilling["notices"] =
    state === "billing-railway"
      ? [{ tone: "warn", text: c.notices.railway.text, action: { label: c.notices.railway.action, href: href.settings } }]
      : state === "billing-unreconciled"
        ? [{ tone: "info", text: c.notices.unreconciled }]
        : noRate
          ? [{ tone: "warn", text: c.notices.noRate.text, action: { label: c.notices.noRate.action, href: href.settings } }]
          : state === "billing-error"
            ? [{ tone: "danger", text: c.notices.error.text, action: { label: c.notices.error.action, href: href.retry } }]
            : undefined;

  const f = c.freshness;
  return {
    texts: c.texts,
    kpis,
    commission: (1 + COMMISSION).toLocaleString(lang === "es" ? "es-ES" : "en-GB", { minimumFractionDigits: 3 }),
    freshness: [
      state === "billing-unreconciled" ? f.openrouterLate : f.openrouter,
      state === "billing-railway" ? f.railwayOff : f.railway,
      f.ecb,
    ],
    total: {
      bots: String(botsTotal),
      conversations: count(lang, conversations),
      fee: euro(lang, fee),
      infra: noRate ? null : euro(lang, infra),
      ai: noRate ? null : euro(lang, ai),
      today: noRate ? null : euro(lang, today),
      forecast: noRate ? null : euro(lang, forecast),
      errors: String(errors),
    },
    notices,
  };
}
