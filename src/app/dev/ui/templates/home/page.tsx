import { Button } from "@/ui/controls/Button";
import { Finding } from "@/ui/feedback/Finding";
import { ClientHomeTemplate } from "@/ui/templates/home/ClientHomeTemplate";

import { galleryContext } from "../../_context";
import type { SearchParams } from "../../_context";
import { T } from "../_sample-b";
import { ShellB } from "../_shell-b";
import { pickState } from "../_state";
import { copy } from "./_copy";
import type { HomeState } from "./_copy";
import { homeProps } from "./_sample";

const STATES: readonly HomeState[] = ["default", "no-finding", "loading", "empty", "error", "no-rate", "provisional"];

/**
 * ClientHomeTemplate in the client shell: ?state=default (with the unanswered finding) | no-finding | loading |
 * empty (first month, no bots) | error (every block failed, with its last good data) | no-rate (no exchange rate:
 * the total is a dash) | provisional (last month not closed yet).
 */
export default async function HomeGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/home`);
  const state = pickState(ctx, STATES);
  const c = copy[ctx.lang];
  const role = "client";
  const shell = ctx.t.shell.client;
  const hasFinding = state === "default" || state === "no-rate" || state === "provisional";
  const props = homeProps(ctx.lang, state, (path) => ctx.href({}, path));

  return (
    <ShellB
      ctx={ctx}
      role={role}
      current="home"
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <ClientHomeTemplate
        {...props}
        finding={
          hasFinding ? (
            <Finding
              tone="warn"
              label={shell.findingLabel}
              action={
                <Button variant="primary" href={ctx.href({ state: "client" }, `${T}/unanswered`)} iconEnd="arrow">
                  {shell.findingAction}
                </Button>
              }
            >
              {shell.finding}
            </Finding>
          ) : undefined
        }
      />
    </ShellB>
  );
}
