import { AppearanceEditorTemplate } from "@/ui/templates/appearance/AppearanceEditorTemplate";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import { sample } from "../../_sample";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import { appearance, snippet } from "./_sample";

const STATES = ["admin", "client", "error"] as const;

/** AppearanceEditorTemplate: ?state=admin | client (texts only) | error (invalid domain, empty AI notice). */
export default async function AppearanceGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/appearance`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const role = state === "client" ? "client" : "admin";
  const error = state === "error";
  const es = appearance.texts.es!;
  const initial = error
    ? {
        ...appearance,
        domains: [...appearance.domains, "lumbre norte.example"],
        texts: { ...appearance.texts, es: { ...es, aiNotice: "" } },
      }
    : appearance;

  return (
    <ShellB
      ctx={ctx}
      role={role}
      current={role === "admin" ? "bots" : "appearances"}
      states={{ label: c.states.label, current: state, items: STATES.map((key) => ({ key, label: c.states[key] })) }}
    >
      <AppearanceEditorTemplate
        // Remount on state change: the editor keeps its own copy of the values.
        key={state}
        title={appearance.name}
        subtitle={c.subtitle}
        backHref={stateHref(ctx, role, `${T}/bot`)}
        canEditStyle={role === "admin"}
        initial={initial}
        locales={c.locales}
        assistantName={sample.bot}
        instanceName={sample.instance}
        snippet={snippet}
        action={noop}
        errors={error ? { domains: c.domainError } : undefined}
        notice={error ? { tone: "danger", text: c.saveError } : undefined}
        texts={c.texts}
      />
    </ShellB>
  );
}
