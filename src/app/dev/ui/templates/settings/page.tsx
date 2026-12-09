import { AnalyticsSettingsTemplate } from "@/ui/templates/settings/AnalyticsSettingsTemplate";
import { BillingSettingsTemplate } from "@/ui/templates/settings/BillingSettingsTemplate";
import { RailwaySettingsTemplate } from "@/ui/templates/settings/RailwaySettingsTemplate";
import type { RailwaySettingsTemplateProps } from "@/ui/templates/settings/RailwaySettingsTemplate";

import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import type { SearchParams } from "../../_context";
import { GalleryFrame } from "../../_frame";
import { AdminShell, StateLinks } from "../_frame-a";
import { pickState, stateHref } from "../_state";
import { MODELS_URL } from "../bot/_sample";
import { copy, SETTINGS_STATES } from "./_copy";
import { billingValues, EFFECTIVE_FROM, fx, prices, projects, SYNCED, WORKSPACE_ID } from "./_sample";

/** "Ajustes" is the last item of the admin navigation. */
const NAV_SETTINGS = 6;

/**
 * Ajustes (admin): ?state=billing|billing-no-fx|billing-error, railway|railway-failed|railway-off|railway-refused
 * and analytics-on|analytics-off|analytics-error.
 */
export default async function SettingsGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, "/dev/ui/templates/settings");
  const state = pickState(ctx, SETTINGS_STATES);
  const c = copy[ctx.lang];
  const query = state === "billing" ? undefined : state;
  const hrefs = {
    // The General tab is the page the panel already had; the gallery has no state for it.
    general: stateHref(ctx, undefined),
    billing: stateHref(ctx, "billing"),
    railway: stateHref(ctx, "railway"),
    analytics: stateHref(ctx, "analytics-on"),
  };
  const synced = SYNCED[ctx.lang];

  let page;
  if (state.startsWith("railway")) {
    const off = state === "railway-off" || state === "railway-refused";
    const connection: RailwaySettingsTemplateProps["connection"] = off
      ? { status: "disconnected", workspaceId: null, lastSync: null, error: null }
      : state === "railway-failed"
        ? { status: "failed", workspaceId: WORKSPACE_ID, lastSync: synced.failed, error: c.sample.railwayError }
        : { status: "connected", workspaceId: WORKSPACE_ID, lastSync: synced.recent, error: null };
    page = (
      <RailwaySettingsTemplate
        texts={c.railway}
        hrefs={hrefs}
        connection={connection}
        projects={off ? { rows: [], refreshed: null } : { rows: projects(ctx.lang), refreshed: synced.list }}
        prices={{ rows: prices(ctx.lang, c.sample.fromStart), measurements: c.sample.measurements, effectiveFrom: EFFECTIVE_FROM[ctx.lang] }}
        connectForm={
          state === "railway-refused" ? { workspaceId: "ws_typed", errors: { token: c.sample.tokenRefused } } : undefined
        }
        actions={{ connect: noop, disconnect: noop, syncNow: noop, refreshProjects: noop, setPrice: noop }}
      />
    );
  } else if (state.startsWith("analytics")) {
    const values =
      state === "analytics-off"
        ? { model: "", idleMinutes: "30" }
        : state === "analytics-error"
          ? { model: "qwen4", idleMinutes: "5" }
          : { model: "qwen/qwen4-35b-a3b", idleMinutes: "30" };
    page = (
      <AnalyticsSettingsTemplate
        texts={c.analytics}
        hrefs={hrefs}
        values={values}
        errors={state === "analytics-error" ? { model: c.sample.modelInvalid, idleMinutes: c.sample.idleInvalid } : undefined}
        modelsUrl={MODELS_URL}
        action={noop}
      />
    );
  } else {
    page = (
      <BillingSettingsTemplate
        texts={c.billing}
        hrefs={hrefs}
        values={state === "billing-error" ? { ...billingValues, openrouterFeePct: "abc" } : billingValues}
        errors={state === "billing-error" ? { openrouterFeePct: c.sample.feeInvalid } : undefined}
        fx={state === "billing-no-fx" ? null : fx(ctx.lang)}
        action={noop}
      />
    );
  }

  return (
    <GalleryFrame ctx={ctx}>
      <StateLinks ctx={ctx} label={c.statesLabel} states={SETTINGS_STATES.map((s) => [s, c.states[s]] as const)} current={state} />
      <AdminShell ctx={ctx} state={query} current={NAV_SETTINGS}>
        {page}
      </AdminShell>
    </GalleryFrame>
  );
}
