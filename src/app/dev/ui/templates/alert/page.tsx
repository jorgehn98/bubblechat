import { dictionary } from "@/platform/i18n";
import { AlertDetailTemplate } from "@/ui/templates/activity/AlertDetailTemplate";

import type { SearchParams } from "../../_context";
import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import { ShellB } from "../_shell-b";
import { pickState, stateHref } from "../_state";
import { T } from "../_sample-b";
import { alertSample, LABELS, STATES } from "./_sample";

/** AlertDetailTemplate (admin only): ?state=full | minimal | rtl | text-url. */
export default async function AlertGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, `${T}/alert`);
  const { lang } = ctx;
  const state = pickState(ctx, STATES);
  const a = dictionary(lang).activity;
  const labels = LABELS[lang];
  const role = "admin";

  return (
    <ShellB ctx={ctx} role={role} current="activity" states={{ label: labels.label, current: state, items: STATES.map((key) => ({ key, label: labels[key] })) }}>
      <AlertDetailTemplate
        {...alertSample(lang, state)}
        backHref={stateHref(ctx, undefined, `${T}/activity`)}
        deleteAction={noop}
        texts={{ ...a.alerts.detail, levels: a.levels, missing: a.missing }}
      />
    </ShellB>
  );
}