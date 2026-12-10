import { LoginTemplate } from "@/ui/templates/login/LoginTemplate";

import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import type { SearchParams } from "../../_context";
import { GalleryFrame } from "../../_frame";
import { sample } from "../../_sample";
import { localeOptions, StateLinks } from "../_frame-a";
import { pickState } from "../_state";
import { copy } from "./_copy";
import { typed } from "./_sample";

const STATES = ["default", "error", "limited", "whitelabel"] as const;

/** LoginTemplate: ?state=default|error|limited|whitelabel. The pending state comes from the form itself (SubmitButton). */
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
        action={noop}
        error={state === "error" ? c.error : undefined}
        notice={state === "limited" ? c.notice : undefined}
        email={state === "error" ? typed.email : undefined}
      />
    </GalleryFrame>
  );
}
