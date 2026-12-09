import { ActivityTemplate } from "@/ui/templates/activity/ActivityTemplate";

import type { SearchParams } from "../../_context";
import { galleryContext } from "../../_context";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import type { ActivityState } from "./_copy";
import { actorOptions, changeRows, clientOptions, coreOptions, eventRows, range, subjectTypeOptions } from "./_sample";

const STATES: readonly ActivityState[] = ["events", "events-filtered", "events-empty", "events-nomatch", "changes", "changes-empty", "error"];

/** The "all" option first, which the caller words (a select's first option is its empty value). */
const withAll = (label: string, options: Array<{ value: string; label: string }>) => [{ value: "", label }, ...options];

/**
 * ActivityTemplate (admin only): ?state=events | events-filtered (filters applied, some rows) | events-empty |
 * events-nomatch (filters applied, no rows) | changes | changes-empty | error (the read failed).
 */
export default async function ActivityGallery({ searchParams }: { searchParams: SearchParams }) {
  const path = `${T}/activity`;
  const ctx = await galleryContext(searchParams, path);
  const { lang } = ctx;
  const c = copy[lang];
  const state = pickState(ctx, STATES);
  const tab = state.startsWith("changes") ? "changes" : "events";
  const filtered = state === "events-filtered" || state === "events-nomatch";
  const withRows = state === "events" || state === "events-filtered" || state === "changes";

  // The real page keeps the tab; the gallery keeps its parameters and the state.
  const hidden: Record<string, string> = { state };
  for (const key of ["lang", "theme", "accent"]) {
    const value = ctx.param(key);
    if (value) hidden[key] = value;
  }

  const dates = filtered ? range : {};
  const common = {
    hrefs: { events: stateHref(ctx, "events"), changes: stateHref(ctx, "changes") },
    filterAction: path,
    hidden,
    filtered,
    clearFiltersHref: stateHref(ctx, tab),
    pagination: withRows
      ? {
          label: c.pages.label,
          status: tab === "events" ? c.pages.events : c.pages.changes,
          previous: { label: c.pages.previous, disabled: true },
          // The last page of the filtered or change log has nothing after it.
          next: state === "events" ? { label: c.pages.next, href: `${stateHref(ctx, state)}#page-2` } : { label: c.pages.next, disabled: true },
        }
      : undefined,
    error: state === "error" ? { retryHref: stateHref(ctx, "error") } : undefined,
    texts: { ...c.texts, subtitle: c.subtitle },
  };
  const clients = withAll(c.all.client, clientOptions);
  const role = "admin";

  return (
    <ShellB
      ctx={ctx}
      role={role}
      current="activity"
      states={{ label: c.statesLabel, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      {tab === "events" ? (
        <ActivityTemplate
          {...common}
          tab="events"
          rows={withRows ? eventRows(lang, state === "events-filtered" ? "error" : undefined) : []}
          filters={{
            level: filtered ? "error" : "",
            client: { options: clients, value: "" },
            core: { options: withAll(c.all.core, coreOptions), value: state === "events-nomatch" ? "privacy" : "" },
            ...dates,
          }}
        />
      ) : (
        <ActivityTemplate
          {...common}
          tab="changes"
          rows={withRows ? changeRows(lang) : []}
          filters={{
            client: { options: clients, value: "" },
            actor: {
              options: withAll(c.all.actor, [{ value: "system", label: c.texts.actor.system }, ...actorOptions]),
              value: "",
            },
            subjectType: { options: withAll(c.all.subjectType, subjectTypeOptions(lang)), value: "" },
          }}
        />
      )}
    </ShellB>
  );
}
