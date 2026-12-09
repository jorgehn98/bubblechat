import { accountView } from "@/app/(panel)/clients/[id]/_openrouter";
import { dictionary } from "@/platform/i18n";
import { ClientDetailTemplate } from "@/ui/templates/client/ClientDetailTemplate";

import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import type { SearchParams } from "../../_context";
import { GalleryFrame } from "../../_frame";
import { AdminShell, StateLinks } from "../_frame-a";
import { pickState, stateHref } from "../_state";
import { copy, OPENROUTER_STATES, SPEND_STATES } from "./_copy";
import type { ClientState } from "./_copy";
import { accounts, bots, client, oneTime, spendSample, users } from "./_sample";

const STATES: readonly ClientState[] = ["default", "bots", "archived", "created", "empty-users", ...OPENROUTER_STATES, ...SPEND_STATES];

/**
 * ClientDetailTemplate inside the admin shell: ?state=default|bots|archived|created|empty-users, and the
 * OpenRouter tab's or-pending|or-ready|or-failed|or-enable-failed|or-disabled|or-manual|or-instance, and the Gasto tab's
 * spend|spend-loading|spend-error|spend-closed|spend-provisional|spend-no-source|spend-railway|spend-manual|spend-railway-off|spend-no-fx|spend-empty.
 */
export default async function ClientGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, "/dev/ui/templates/client");
  const state = pickState(ctx, STATES);
  const c = copy[ctx.lang];
  const query = state === "default" ? undefined : state;
  const emptyUsers = state === "empty-users";
  const account = OPENROUTER_STATES.find((s) => s === state);
  const spendState = SPEND_STATES.find((s) => s === state);
  // The month picker is a GET form: it must carry the gallery's own parameters.
  const keptParams = Object.fromEntries(
    (["lang", "theme", "accent"] as const).flatMap((key) => {
      const value = ctx.param(key);
      return value ? [[key, value]] : [];
    }),
  );
  const userRows = emptyUsers ? [] : users(ctx.lang);
  const botRows = emptyUsers ? [] : bots.map((b) => ({ ...b, href: ctx.href({}, b.href) }));

  return (
    <GalleryFrame ctx={ctx}>
      <StateLinks ctx={ctx} label={c.statesLabel} states={STATES.map((s) => [s, c.states[s]] as const)} current={state} />
      <AdminShell ctx={ctx} state={query} current={0}>
        <ClientDetailTemplate
          texts={c.texts}
          client={{
            ...client,
            status: state === "archived" || state === "or-disabled" ? "archived" : "active",
            subtitle: emptyUsers ? c.emptySubtitle : c.subtitle,
          }}
          section={spendState !== undefined ? "spend" : account !== undefined ? "openrouter" : state === "bots" ? "bots" : "users"}
          tabs={{ users: stateHref(ctx, undefined), bots: stateHref(ctx, "bots"), openrouter: stateHref(ctx, "or-ready"), spend: stateHref(ctx, "spend") }}
          openrouter={{
            ...accountView(dictionary(ctx.lang), accounts[account ?? "or-ready"]),
            actions: { retry: noop, create: noop, enable: noop, useWorkspace: noop, pasteKey: noop },
          }}
          spend={{
            texts: c.spend,
            ...spendSample(ctx.lang, spendState ?? "spend", {
              retry: stateHref(ctx, spendState),
              action: "/dev/ui/templates/client",
              settings: ctx.href({ state: "railway" }, "/dev/ui/templates/settings"),
              hidden: { ...keptParams, state: spendState ?? "spend" },
            }),
            actions: { reclose: () => noop, savePricing: noop, saveSource: noop },
          }}
          meta={{ users: c.meta.users(userRows.length), bots: c.meta.bots(botRows.length) }}
          actions={{
            renameHref: "#rename",
            archive: noop,
            restore: noop,
            resetPassword: () => noop,
            deactivate: () => noop,
            activate: () => noop,
            createUser: noop,
          }}
          users={userRows}
          bots={botRows}
          oneTimePassword={state === "created" ? oneTime : undefined}
        />
      </AdminShell>
    </GalleryFrame>
  );
}
