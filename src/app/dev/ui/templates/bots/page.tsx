import { BotsListTemplate } from "@/ui/templates/bots/BotsListTemplate";

import type { SearchParams } from "../../_context";
import { galleryContext } from "../../_context";
import { sample } from "../../_sample";
import { pickState, ShellB, stateHref } from "../_shell-b";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import { bots } from "./_sample";

const STATES = ["admin", "client", "empty", "loading"] as const;

/** BotsListTemplate: ?state=admin | client | empty | loading. */
export default async function BotsGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/bots`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const scope = state === "client" ? "client" : "admin";
  const botHref = stateHref(ctx, scope, `${T}/bot`);
  const rows = (scope === "client" ? bots.filter((b) => b.client?.name === sample.client.name) : bots).map((b) => ({
    ...b,
    href: botHref,
  }));
  const texts =
    scope === "client"
      ? { ...c.admin, subtitle: c.client.subtitle, listTitle: c.client.listTitle, listMeta: c.client.listMeta, empty: c.client.empty }
      : c.admin;

  return (
    <ShellB
      ctx={ctx}
      role={scope}
      current={scope === "admin" ? "bots" : "home"}
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <BotsListTemplate
        scope={scope}
        bots={state === "empty" ? [] : rows}
        loading={state === "loading"}
        newBotHref="#new-bot"
        texts={state === "empty" ? { ...texts, subtitle: undefined, listMeta: undefined } : texts}
      />
    </ShellB>
  );
}
