import { UnansweredTemplate } from "@/ui/templates/unanswered/UnansweredTemplate";
import type { UnansweredView } from "@/ui/templates/unanswered/UnansweredTemplate";

import type { SearchParams } from "../../_context";
import { galleryContext } from "../../_context";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { botOptions } from "../knowledge/_sample";
import { copy } from "./_copy";
import { months, rows } from "./_sample";

const STATES = ["client", "admin", "loading", "empty", "error", "analytics-off", "admin-analytics-off"] as const;

/**
 * UnansweredTemplate: ?state=client (the month's questions, with "Añadir al conocimiento") | admin (the same, with the
 * link back to the bot) | loading | empty (nothing unanswered this month) | error (the list failed to load) |
 * analytics-off (client: one sentence) | admin-analytics-off (with the link to the analytics settings).
 */
export default async function UnansweredGallery({ searchParams }: { searchParams: SearchParams }) {
  const path = `${T}/unanswered`;
  const ctx = await galleryContext(searchParams, path);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const admin = state === "admin" || state === "admin-analytics-off";
  const role = admin ? "admin" : "client";
  const month = months[0]!;

  const view: UnansweredView =
    state === "loading"
      ? { state: "loading" }
      : state === "error"
        ? { state: "error", retryHref: stateHref(ctx, state) }
        : state === "analytics-off" || state === "admin-analytics-off"
          ? { state: "off", settingsHref: admin ? stateHref(ctx, "analytics-off", `${T}/settings`) : undefined }
          : {
              state: "ready",
              rows:
                state === "empty"
                  ? []
                  : rows(ctx.lang, {
                      conversation: stateHref(ctx, role, `${T}/transcript`),
                      // The knowledge form opens on the text tab with the question already written.
                      add: stateHref(ctx, admin ? "add-question" : "client-add-question", `${T}/knowledge`),
                    }),
            };

  return (
    <ShellB
      ctx={ctx}
      role={role}
      current={admin ? "bots" : "unanswered"}
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <UnansweredTemplate
        back={admin ? { href: stateHref(ctx, "admin", `${T}/bot`), label: c.back } : undefined}
        title={c.title}
        subtitle={c.subtitle(month.label[ctx.lang])}
        // A client with several bots picks one; the admin comes from a bot's page.
        bots={
          admin
            ? undefined
            : { label: c.bots.label, name: "bot", options: botOptions, value: "faro", action: path, submitLabel: c.bots.submit, hidden: { state, month: month.value } }
        }
        month={{
          value: month.value,
          options: months.map((m) => ({ value: m.value, label: m.label[ctx.lang] })),
          action: path,
          hidden: { state, bot: "faro" },
        }}
        view={view}
        listMeta={c.listMeta}
        emptyAction={{ href: stateHref(ctx, admin ? "ready" : "client", `${T}/knowledge`), label: c.emptyAction }}
        admin={admin}
        texts={c.texts}
      />
    </ShellB>
  );
}
