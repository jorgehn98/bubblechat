import { PasswordChangeTemplate } from "@/ui/templates/password/PasswordChangeTemplate";

import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import type { SearchParams } from "../../_context";
import { GalleryFrame } from "../../_frame";
import { sample } from "../../_sample";
import { localeOptions, StateLinks } from "../_frame-a";
import { pickState } from "../_state";
import { copy } from "./_copy";
import { account } from "./_sample";

const STATES = ["default", "errors", "same"] as const;

/** PasswordChangeTemplate: ?state=default|errors|same. */
export default async function PasswordGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, "/dev/ui/templates/password");
  const state = pickState(ctx, STATES);
  const c = copy[ctx.lang];
  const query = state === "default" ? undefined : state;
  const errors =
    state === "errors"
      ? { next: c.errors.tooShort, confirm: c.errors.mismatch }
      : state === "same"
        ? { next: c.errors.same }
        : undefined;

  return (
    <GalleryFrame ctx={ctx}>
      <StateLinks ctx={ctx} label={c.statesLabel} states={STATES.map((s) => [s, c.states[s]] as const)} current={state} />
      <PasswordChangeTemplate
        brand={{ name: sample.instance, accent: ctx.accent }}
        theme={{ legend: c.theme, labels: ctx.t.toolbar.themes }}
        locale={{ label: c.language, value: ctx.lang, options: localeOptions(ctx, query, true) }}
        source={{ href: "/source", label: c.source }}
        texts={c.texts}
        account={account.email}
        action={noop}
        signOut={noop}
        errors={errors}
      />
    </GalleryFrame>
  );
}
