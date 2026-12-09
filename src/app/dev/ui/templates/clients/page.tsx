import { Button } from "@/ui/controls/Button";
import { Finding } from "@/ui/feedback/Finding";
import { ClientFormTemplate } from "@/ui/templates/clients/ClientFormTemplate";
import { ClientsListTemplate } from "@/ui/templates/clients/ClientsListTemplate";
import { ErrorsFinding } from "@/ui/templates/home/ErrorsFinding";
import { SpendAnomalyFinding } from "@/ui/templates/home/SpendAnomalyFinding";
import { UncappedBotsFinding } from "@/ui/templates/home/UncappedBotsFinding";

import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import type { SearchParams } from "../../_context";
import { GalleryFrame } from "../../_frame";
import { AdminShell, StateLinks } from "../_frame-a";
import { pickState, stateHref } from "../_state";
import { copy } from "./_copy";
import type { ClientsState } from "./_copy";
import { billingCopy } from "./_billing-copy";
import { billingFor, isBilling, moneyById } from "./_billing-sample";
import { BILLING_STATES } from "./_billing-sample";
import { clientRows, search } from "./_sample";

// The money view is the default: it is what the admin lands on once T56 wires it. The plain list keeps its states.
const STATES: readonly ClientsState[] = [
  ...BILLING_STATES,
  "default",
  "errors",
  "archived",
  "all",
  "empty",
  "no-results",
  "loading",
  "new",
  "new-error",
];

/**
 * ClientsListTemplate and ClientFormTemplate (?state=new, new-error) inside the admin shell.
 * Money view (default, ?state=billing): the month's KPIs and the table with fee, infrastructure, AI, margin, total so
 * far and forecast, with its finding by priority: billing (spend anomaly) | billing-errors | billing-uncapped, and the
 * block states billing-loading | billing-empty | billing-error | billing-no-rate | billing-railway |
 * billing-unreconciled | billing-marks. Plain list: ?state=default (the password finding) | errors | archived | all |
 * empty | no-results | loading.
 */
export default async function ClientsGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, "/dev/ui/templates/clients");
  const state = pickState(ctx, STATES);
  const c = copy[ctx.lang];
  const query = state === BILLING_STATES[0] ? undefined : state;
  const money = isBilling(state) ? state : undefined;
  const b = billingCopy[ctx.lang];
  const href = (s?: ClientsState) => stateHref(ctx, s);

  const all = clientRows(ctx.lang, (path) => ctx.href({}, path));
  const tab = state === "archived" ? "archived" : state === "all" ? "all" : "active";
  const moneyRows = money === undefined ? {} : moneyById(ctx.lang, money);
  const rows =
    state === "empty" || state === "no-results" || state === "loading" || state === "billing-empty" || state === "billing-loading"
      ? []
      : all.filter((r) => tab === "all" || r.status === tab).map((r) => ({ ...r, money: moneyRows[r.id] }));

  const page =
    state === "new" || state === "new-error" ? (
      <ClientFormTemplate
        texts={c.form}
        action={noop}
        cancelHref={href()}
        values={state === "new-error" ? { name: search.name, coat: search.invalidCoat } : undefined}
        errors={state === "new-error" ? { coat: c.coatError } : undefined}
      />
    ) : (
      <ClientsListTemplate
        texts={{ ...c.list, noResults: c.noResults(search.noMatch, c.statusTabs.active) }}
        subtitle={state === "empty" || state === "billing-empty" ? c.emptySubtitle : money !== undefined ? b.subtitle : c.subtitle}
        newClientHref={href("new")}
        finding={
          state === "billing" ? (
            <SpendAnomalyFinding {...b.findings.anomaly} href={ctx.href({}, "/dev/ui/templates/bot")} />
          ) : state === "billing-errors" ? (
            <ErrorsFinding {...b.findings.errors} href={ctx.href({ state: "events-filtered" }, "/dev/ui/templates/activity")} />
          ) : state === "billing-uncapped" ? (
            <UncappedBotsFinding {...b.findings.uncapped} href={ctx.href({ state: "spend-none" }, "/dev/ui/templates/bot")} />
          ) : money !== undefined ? undefined : state === "errors" ? (
            <ErrorsFinding {...c.errorsFinding} href={ctx.href({ state: "events-filtered" }, "/dev/ui/templates/activity")} />
          ) : state === "default" ? (
            <Finding
              tone="warn"
              label={c.finding.label}
              action={
                <Button variant="primary" href={ctx.href({}, "/dev/ui/templates/client")} iconEnd="arrow">
                  {c.finding.action}
                </Button>
              }
            >
              {c.finding.text}
            </Finding>
          ) : undefined
        }
        rows={rows}
        hasClients={state !== "empty" && state !== "billing-empty"}
        meta={money !== undefined ? b.meta : c.meta(rows.length)}
        filters={{
          action: ctx.href({}),
          query: state === "no-results" ? search.noMatch : undefined,
          hidden: tab === "active" ? undefined : { state: tab },
          statusTabs: [
            { href: href(money !== undefined ? state : undefined), label: c.statusTabs.active, current: tab === "active" },
            { href: href("archived"), label: c.statusTabs.archived, current: tab === "archived" },
            { href: href("all"), label: c.statusTabs.all, current: tab === "all" },
          ],
          clearHref: href(),
        }}
        pagination={
          state === "all"
            ? {
                label: c.pages.label,
                status: c.pages.status,
                previous: { label: c.pages.previous, disabled: true },
                next: { label: c.pages.next, disabled: true },
              }
            : undefined
        }
        loading={state === "loading" || state === "billing-loading"}
        billing={
          money !== undefined
            ? billingFor(ctx.lang, money, { retry: href(money), settings: ctx.href({}, "/dev/ui/templates/settings") })
            : undefined
        }
      />
    );

  return (
    <GalleryFrame ctx={ctx}>
      <StateLinks ctx={ctx} label={c.statesLabel} states={STATES.map((s) => [s, c.states[s]] as const)} current={state} />
      <AdminShell ctx={ctx} state={query} current={0}>
        {page}
      </AdminShell>
    </GalleryFrame>
  );
}
