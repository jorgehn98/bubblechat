import { BotFormTemplate } from "@/ui/templates/bot/BotFormTemplate";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import { attempt, clients, MODELS_URL } from "./_sample";

const STATES = ["default", "error"] as const;

/** BotFormTemplate (admin only): ?state=default | error (what the server rejected, with the admin's values kept). */
export default async function BotFormGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/bot-form`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const error = state === "error";
  const role = "admin";

  return (
    <ShellB
      ctx={ctx}
      role={role}
      current="bots"
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <BotFormTemplate
        // Remount on state change: the fields keep their own values.
        key={state}
        action={noop}
        backHref={stateHref(ctx, "admin", `${T}/bots`)}
        clients={clients.map((client) => ({ id: client.id, label: client.name }))}
        modelsUrl={MODELS_URL}
        values={error ? attempt : undefined}
        errors={
          error
            ? { name: c.errors.name, systemPrompt: c.errors.systemPrompt, fallbackModels: c.errors.fallbackModels }
            : undefined
        }
        formError={error ? c.formError : undefined}
        texts={c.texts}
      />
    </ShellB>
  );
}
