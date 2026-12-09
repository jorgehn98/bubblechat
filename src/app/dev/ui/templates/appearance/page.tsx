import { AppearanceEditorTemplate } from "@/ui/templates/appearance/AppearanceEditorTemplate";
import type { AppearanceValues } from "@/ui/templates/appearance/AppearanceEditorTemplate";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import { sample } from "../../_sample";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { copy } from "./_copy";
import { appearance, images, snippet } from "./_sample";

const STATES = ["admin", "client", "error", "noImages", "create"] as const;

/**
 * AppearanceEditorTemplate: ?state=admin | client (texts and images only) | error (invalid domain,
 * empty AI notice, bad images) | noImages (no current logo or avatar) | create (no snippet, no images).
 */
export default async function AppearanceGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/appearance`);
  const c = copy[ctx.lang];
  const state = pickState(ctx, STATES);
  const role = state === "client" ? "client" : "admin";
  const error = state === "error";
  const create = state === "create";
  const es = appearance.texts.es!;
  // ?radius=sm|md|lg overrides the sample's radius, to see the preview's corners.
  const radius = (["sm", "md", "lg"] as const).find((r) => r === ctx.param("radius")) ?? appearance.radius;
  const initial: AppearanceValues = create
    ? { ...appearance, name: "", domains: [], poweredBy: { mode: "inherit", name: "", url: "" } }
    : error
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
        title={create ? c.create.title : appearance.name}
        subtitle={create ? c.create.subtitle : c.subtitle}
        backHref={stateHref(ctx, role, `${T}/bot`)}
        canEditStyle={role === "admin"}
        initial={{ ...initial, radius }}
        sharedSuffixes={["github.io"]}
        locales={c.locales}
        assistantName={sample.bot}
        instanceName={sample.instance}
        snippet={create ? undefined : snippet}
        images={create ? undefined : state === "noImages" ? {} : images}
        action={noop}
        errors={error ? { domains: c.domainError, ...c.imageErrors } : undefined}
        notice={error ? { tone: "danger", text: c.saveError } : undefined}
        texts={create ? { ...c.texts, save: c.create.save, saving: c.create.saving } : c.texts}
      />
    </ShellB>
  );
}
