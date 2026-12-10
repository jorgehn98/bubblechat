import { CatalogueTemplate } from "@/ui/templates/catalogue/CatalogueTemplate";
import { fill } from "@/ui/templates/fill";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import { count } from "../../_sample";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import { REF_KEY, bots, columns, pageStatus, rows, totalRows } from "./_sample";

const STATES = ["default", "search", "empty", "no-results", "similar", "edit-row", "new-row", "columns", "client", "loading"] as const;

const QUERY: Partial<Record<(typeof STATES)[number], string>> = { search: "casc", "no-results": "sillin", similar: "ebkie-kit" };

/** CatalogueTemplate: ?state=default | search | empty | no-results | edit-row | new-row | columns | client | loading. */
export default async function CatalogueGallery({ searchParams }: { searchParams: SearchParams }) {
  const path = `${T}/catalogue`;
  const ctx = await galleryContext(searchParams, path);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const client = state === "client";
  const role = client ? "client" : "admin";
  const query = QUERY[state];
  const editRow = stateHref(ctx, "edit-row");

  // "similar": nothing contains the query (a typo), the page shows the closest rows.
  const shown =
    state === "empty" || state === "loading" || state === "no-results"
      ? []
      : state === "similar"
        ? rows.filter((r) => r.cells[REF_KEY]!.toLowerCase().startsWith("ebike-kit")).map((r) => ({ ...r, href: editRow }))
        : rows
          .filter((r) => query === undefined || r.cells[REF_KEY]!.toLowerCase().includes(query))
          .map((r) => ({ ...r, href: editRow }));

  const editing = rows[2]!;
  const editor =
    state === "edit-row"
      ? {
          rowId: editing.id,
          values: Object.fromEntries(Object.entries(editing.cells).map(([k, v]) => [k, v ?? ""])),
          action: noop,
          deleteAction: noop,
          cancelHref: stateHref(ctx, undefined),
        }
      : state === "new-row"
        ? {
            values: { [REF_KEY]: "EBIKE-KIT-250", nombre: "Kit de motor eléctrico 250 W (doble batería)", familia: "Motores" },
            action: noop,
            errors: { [REF_KEY]: c.duplicateRef },
            cancelHref: stateHref(ctx, undefined),
          }
        : undefined;

  return (
    <ShellB
      ctx={ctx}
      role={role}
      current={client ? "knowledge" : "bots"}
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <CatalogueTemplate
        header={{
          title: c.title,
          subtitle:
            state === "empty"
              ? c.emptySubtitle
              : fill(c.subtitle, { rows: count(ctx.lang, totalRows), columns: count(ctx.lang, columns.length) }),
          // A client user with two bots picks one; the admin arrives from the bot's page.
          bots: client
            ? { label: c.bot.label, name: "bot", options: bots, value: "faro", action: path, submitLabel: c.bot.submit, hidden: { state, lang: ctx.lang } }
            : undefined,
          sections: {
            label: c.sections.label,
            items: [
              { href: stateHref(ctx, client ? "client" : undefined, `${T}/knowledge`), label: c.sections.documents },
              { href: stateHref(ctx, state === "client" ? "client" : undefined), label: c.sections.catalogue, current: true },
            ],
          },
        }}
        columns={columns}
        refKey={REF_KEY}
        rows={shown}
        similarToSearch={state === "similar"}
        search={{
          action: path,
          name: "q",
          value: query,
          // The real page keeps the bot; the gallery keeps its state and language.
          hidden: { state: "search", lang: ctx.lang },
          clearHref: stateHref(ctx, undefined),
        }}
        meta={state === "empty" ? undefined : c.meta}
        pagination={
          query === undefined
            ? { status: pageStatus(ctx.lang, 1, 50, totalRows), next: `${stateHref(ctx, state)}#page-2` }
            : { status: pageStatus(ctx.lang, 1, shown.length, shown.length) }
        }
        links={{ import: stateHref(ctx, undefined, `${T}/catalogue-import`), addRow: stateHref(ctx, "new-row") }}
        exportCsv={{ action: path, hidden: { bot: "faro" } }}
        // The real page sends a new key with each failed save.
        columnsForm={{ action: noop, openKey: state === "columns" ? state : undefined }}
        editor={editor}
        loading={state === "loading"}
        canEditAgent={!client}
        agent={
          client
            ? undefined
            : {
                enabled: true,
                description: state === "empty" ? c.agentEmpty : fill(c.agentDescription, { rows: count(ctx.lang, totalRows) }),
                action: noop,
              }
        }
        texts={c.texts}
      />
    </ShellB>
  );
}