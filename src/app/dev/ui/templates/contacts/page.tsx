import { ContactsListTemplate } from "@/ui/templates/leads/ContactsListTemplate";

import type { SearchParams } from "../../_context";
import { galleryContext } from "../../_context";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import { appearanceOptions, botOptions, leadRows, range } from "./_sample";

const STATES = ["admin", "client", "empty", "no-results", "loading"] as const;

/** ContactsListTemplate: ?state=admin (one bot, from the bot) | client (all their bots) | empty | no-results | loading. */
export default async function ContactsGallery({ searchParams }: { searchParams: SearchParams }) {
  const path = `${T}/contacts`;
  const ctx = await galleryContext(searchParams, path);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const scope = state === "client" ? "client" : "admin";
  const here = stateHref(ctx, state);
  const rows = state === "empty" || state === "no-results" ? [] : leadRows(ctx.lang, scope, stateHref(ctx, scope === "client" ? "client" : undefined, `${T}/contact`));

  return (
    <ShellB
      ctx={ctx}
      role={scope}
      current={scope === "client" ? "contacts" : "bots"}
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <ContactsListTemplate
        scope={scope}
        rows={rows}
        columns={[
          { key: "name", label: c.columns.name },
          { key: "phone", label: c.columns.phone },
        ]}
        filterAction={path}
        filters={{
          // The client's bot filter only exists with several bots.
          bot: scope === "client" ? { options: [{ value: "", label: c.allBots }, ...botOptions], value: "" } : undefined,
          appearance: { options: [{ value: "", label: c.allAppearances }, ...appearanceOptions], value: "" },
          from: range.from,
          to: range.to,
          delivery: state === "no-results" ? "failed" : "",
          // The real page keeps the bot it shows; the gallery keeps its ?state=.
          hidden: state === "admin" ? undefined : { state },
        }}
        filtered={state === "no-results"}
        clearFiltersHref={here}
        // The real export keeps the filters; the gallery keeps its ?state=.
        exportCsv={state === "empty" ? undefined : { action: path, hidden: { state } }}
        backHref={scope === "admin" ? stateHref(ctx, "admin", `${T}/bot`) : undefined}
        emptyAction={state === "empty" ? { href: stateHref(ctx, "empty", `${T}/lead-form`), label: c.emptyAction } : undefined}
        pagination={{
          label: c.pages,
          status: c.page,
          previous: { label: c.previous, disabled: true },
          next: { label: c.next, href: `${here}#page-2` },
        }}
        loading={state === "loading"}
        texts={{
          ...c.texts,
          subtitle: c.subtitle[scope],
          listMeta: state === "admin" || state === "client" ? c.listMeta[scope] : undefined,
        }}
      />
    </ShellB>
  );
}