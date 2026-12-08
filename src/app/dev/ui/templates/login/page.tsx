import { LoginTemplate } from "@/ui/templates/login/LoginTemplate";

import { galleryContext } from "../../_context";
import type { SearchParams } from "../../_context";
import { GalleryFrame } from "../../_frame";
import { sample } from "../../_sample";
import { localeOptions, pickState, stateHref, StateLinks } from "../_frame-a";
import { copy } from "./_copy";
import { typed } from "./_sample";

const STATES = ["default", "error", "loading", "limited", "whitelabel"] as const;

/** LoginTemplate: ?state=default|error|loading|limited|whitelabel. */
export default async function LoginGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, "/dev/ui/templates/login");
  const state = pickState(ctx, STATES);
  const c = copy[ctx.lang];
  const query = state === "default" ? undefined : state;
  const whiteLabel = state === "whitelabel";

  return (
    <GalleryFrame ctx={ctx}>
      <StateLinks ctx={ctx} label={c.statesLabel} states={STATES.map((s) => [s, c.states[s]] as const)} current={state} />
      <LoginTemplate
        brand={
          whiteLabel
            ? { name: sample.whiteLabel, logoUrl: sample.whiteLabelLogo, accent: ctx.accent }
            : { name: sample.instance, accent: ctx.accent }
        }
        theme={{ legend: c.theme, labels: ctx.t.toolbar.themes }}
        locale={{ label: c.language, value: ctx.lang, options: localeOptions(ctx, query, true) }}
        source={{ href: "/source", label: c.source }}
        texts={c.texts}
        action={stateHref(ctx, query)}
        error={state === "error" ? c.error : undefined}
        notice={state === "limited" ? c.notice : undefined}
        pending={state === "loading"}
        email={state === "error" || state === "loading" ? typed.email : undefined}
      />
    </GalleryFrame>
  );
}
