import { ClientDetailTemplate } from "@/ui/templates/client/ClientDetailTemplate";

import { galleryContext } from "../../_context";
import type { SearchParams } from "../../_context";
import { GalleryFrame } from "../../_frame";
import { AdminShell, pickState, stateHref, StateLinks } from "../_frame-a";
import { copy } from "./_copy";
import type { ClientState } from "./_copy";
import { bots, client, oneTime, users } from "./_sample";

const STATES: readonly ClientState[] = ["default", "bots", "archived", "created", "empty-users"];

/** ClientDetailTemplate inside the admin shell: ?state=default|bots|archived|created|empty-users. */
export default async function ClientGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, "/dev/ui/templates/client");
  const state = pickState(ctx, STATES);
  const c = copy[ctx.lang];
  const query = state === "default" ? undefined : state;
  const here = stateHref(ctx, query);
  const emptyUsers = state === "empty-users";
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
            status: state === "archived" ? "archived" : "active",
            subtitle: emptyUsers ? c.emptySubtitle : c.subtitle,
          }}
          section={state === "bots" ? "bots" : "users"}
          tabs={{ users: stateHref(ctx, undefined), bots: stateHref(ctx, "bots") }}
          meta={{ users: c.meta.users(userRows.length), bots: c.meta.bots(botRows.length) }}
          actions={{
            renameHref: "#rename",
            archive: here,
            restore: here,
            resetPassword: () => here,
            deactivate: () => here,
            createUser: here,
          }}
          users={userRows}
          bots={botRows}
          oneTimePassword={state === "created" ? oneTime : undefined}
        />
      </AdminShell>
    </GalleryFrame>
  );
}
