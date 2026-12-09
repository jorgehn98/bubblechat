import { Button } from "@/ui/controls/Button";
import { Finding } from "@/ui/feedback/Finding";
import { ClientFormTemplate } from "@/ui/templates/clients/ClientFormTemplate";
import { ClientsListTemplate } from "@/ui/templates/clients/ClientsListTemplate";
import { ErrorsFinding } from "@/ui/templates/home/ErrorsFinding";

import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import type { SearchParams } from "../../_context";
import { GalleryFrame } from "../../_frame";
import { AdminShell, StateLinks } from "../_frame-a";
import { pickState, stateHref } from "../_state";
import { copy } from "./_copy";
import type { ClientsState } from "./_copy";
import { clientRows, search } from "./_sample";

const STATES: readonly ClientsState[] = ["default", "errors", "archived", "all", "empty", "no-results", "loading", "new", "new-error"];

/**
 * ClientsListTemplate and ClientFormTemplate (?state=new, new-error) inside the admin shell. ?state=errors is the
 * list with the home's errors finding (the last 24 hours) in place of the password one.
 */
export default async function ClientsGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, "/dev/ui/templates/clients");
  const state = pickState(ctx, STATES);
  const c = copy[ctx.lang];
  const query = state === "default" ? undefined : state;
  const href = (s?: ClientsState) => stateHref(ctx, s);

  const all = clientRows(ctx.lang, (path) => ctx.href({}, path));
  const tab = state === "archived" ? "archived" : state === "all" ? "all" : "active";
  const rows =
    state === "empty" || state === "no-results" || state === "loading"
      ? []
      : all.filter((r) => tab === "all" || r.status === tab);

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
        subtitle={state === "empty" ? c.emptySubtitle : c.subtitle}
        newClientHref={href("new")}
        finding={
          state === "errors" ? (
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
        hasClients={state !== "empty"}
        meta={c.meta(rows.length)}
        filters={{
          action: ctx.href({}),
          query: state === "no-results" ? search.noMatch : undefined,
          hidden: tab === "active" ? undefined : { state: tab },
          statusTabs: [
            { href: href(), label: c.statusTabs.active, current: tab === "active" },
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
        loading={state === "loading"}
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
