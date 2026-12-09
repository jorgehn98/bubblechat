import { BotsListTemplate } from "@/ui/templates/bots/BotsListTemplate";

import type { SearchParams } from "../../_context";
import { galleryContext } from "../../_context";
import { count, sample } from "../../_sample";
import { ShellB } from "../_shell-b";
import { T } from "../_sample-b";
import { pickState, stateHref } from "../_state";
import { copy } from "./_copy";
import { bots } from "./_sample";

const STATES = ["admin", "client", "empty", "loading"] as const;

/** BotsListTemplate: ?state=admin | client | empty | loading. */
export default async function BotsGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/bots`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const scope = state === "client" ? "client" : "admin";
  const href = stateHref(ctx, scope, `${T}/bot`);
  const adminRows = bots.map((b) => ({ ...b, href, conversations30d: count(ctx.lang, b.conversations30d) }));
  // A client page gets only its own bots, and never their client or model.
  const clientRows = adminRows
    .filter((b) => b.client.name === sample.client.name)
    .map(({ id, name, status, appearances, conversations30d }) => ({ id, name, href, status, appearances, conversations30d }));
  const empty = state === "empty";
  const loading = state === "loading";
  const shell = {
    ctx,
    role: scope,
    current: scope === "admin" ? "bots" : "home",
    states: { label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) },
  } as const;

  if (scope === "client") {
    const texts = { ...c.admin, subtitle: c.client.subtitle, listTitle: c.client.listTitle, listMeta: c.client.listMeta, empty: c.client.empty };
    return (
      <ShellB {...shell}>
        <BotsListTemplate scope="client" bots={clientRows} texts={texts} />
      </ShellB>
    );
  }
  return (
    <ShellB {...shell}>
      <BotsListTemplate
        scope="admin"
        bots={empty ? [] : adminRows}
        loading={loading}
        newBotHref={stateHref(ctx, undefined, `${T}/bot-form`)}
        texts={empty ? { ...c.admin, subtitle: undefined, listMeta: undefined } : c.admin}
      />
    </ShellB>
  );
}
