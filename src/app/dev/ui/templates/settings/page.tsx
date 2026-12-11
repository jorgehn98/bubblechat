import { Field } from "@/ui/controls/Field";
import { Input } from "@/ui/controls/Input";
import { Card } from "@/ui/data/Card";
import { PageHeader } from "@/ui/layout/PageHeader";
import { AccentField } from "@/ui/templates/settings/AccentField";
import { AnalyticsSettingsTemplate } from "@/ui/templates/settings/AnalyticsSettingsTemplate";
import { BillingSettingsTemplate } from "@/ui/templates/settings/BillingSettingsTemplate";
import { McpAccessTemplate } from "@/ui/templates/settings/McpAccessTemplate";
import { RailwaySettingsTemplate } from "@/ui/templates/settings/RailwaySettingsTemplate";
import type { RailwaySettingsTemplateProps } from "@/ui/templates/settings/RailwaySettingsTemplate";
import styles from "@/ui/templates/settings/settings.module.css";

import { noop } from "../../_actions";
import { galleryContext } from "../../_context";
import type { SearchParams } from "../../_context";
import { sample } from "../../_sample";
import { GalleryFrame } from "../../_frame";
import { AdminShell, StateLinks } from "../_frame-a";
import { pickState, stateHref } from "../_state";
import { MODELS_URL, PROVIDERS_URL } from "../bot/_sample";
import { copy, SETTINGS_STATES } from "./_copy";
import {
  billingValues,
  EFFECTIVE_FROM,
  fx,
  MCP_ENDPOINT,
  MCP_EXAMPLES,
  MCP_SAMPLE,
  mcpTokens,
  mcpTokensAtLimit,
  prices,
  projects,
  projectTokens,
  SYNCED,
  WORKSPACE_ID,
} from "./_sample";

/** "Ajustes" is the last item of the admin navigation. */
const NAV_SETTINGS = 6;

/**
 * Ajustes (admin): ?state=billing|billing-no-fx|billing-error, railway|railway-failed|railway-off|railway-refused|railway-tokens,
 * analytics-on|analytics-off|analytics-error, mcp|mcp-empty|mcp-created|mcp-limit|mcp-error and
 * brand|brand-near-red.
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
    mcp: stateHref(ctx, "mcp"),
  };
  const synced = SYNCED[ctx.lang];

  let page;
  if (state.startsWith("mcp")) {
    page = (
      <McpAccessTemplate
        // Keyed by state: the form's fields are uncontrolled and would keep the previous state's values.
        key={state}
        texts={c.mcp}
        hrefs={hrefs}
        tokens={state === "mcp-empty" ? [] : state === "mcp-limit" ? mcpTokensAtLimit(ctx.lang) : mcpTokens(ctx.lang)}
        endpoint={MCP_ENDPOINT}
        examples={MCP_EXAMPLES}
        created={state === "mcp-created" ? { name: mcpTokens(ctx.lang)[1]!.name, token: MCP_SAMPLE, personalData: true } : undefined}
        createForm={
          state === "mcp-error"
            ? { values: { name: "", personalData: true, expiresInDays: "90" }, errors: { name: c.sample.nameInvalid } }
            : undefined
        }
        limitReached={state === "mcp-limit"}
        actions={{ create: noop, revoke: () => noop }}
      />
    );
  } else if (state.startsWith("brand")) {
    const b = c.brand;
    page = (
      <>
        <PageHeader title={c.mcp.frame.title} subtitle={b.subtitle} />
        <Card title={b.title}>
          <div className={styles.stack}>
            <Field label={b.panelName} help={b.panelNameHelp}>
              {(p) => <Input {...p} name="panelName" maxLength={60} autoComplete="off" defaultValue={sample.instance} />}
            </Field>
            {/* Keyed by state: the field keeps what was typed. */}
            <AccentField
              key={state}
              label={b.accent}
              help={b.accentHelp}
              warning={b.accentWarning}
              name="accent"
              placeholder="#RRGGBB"
              defaultValue={state === "brand" ? "#0891b2" : "#e11d48"}
            />
          </div>
        </Card>
      </>
    );
  } else if (state.startsWith("railway")) {
    const tokens = state === "railway-tokens";
    const off = state === "railway-off" || state === "railway-refused" || tokens;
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
        projectTokens={{ rows: tokens ? projectTokens(ctx.lang, c.sample.railwayError) : [] }}
        projects={off && !tokens ? { rows: [], refreshed: null } : { rows: projects(ctx.lang), refreshed: synced.list }}
        prices={{ rows: prices(ctx.lang, c.sample.fromStart), measurements: c.sample.measurements, effectiveFrom: EFFECTIVE_FROM[ctx.lang] }}
        connectForm={
          state === "railway-refused" ? { workspaceId: "ws_typed", errors: { token: c.sample.tokenRefused } } : undefined
        }
        actions={{
          connect: noop,
          disconnect: noop,
          syncNow: noop,
          refreshProjects: noop,
          saveProjectToken: noop,
          removeProjectToken: () => noop,
          setPrice: noop,
        }}
      />
    );
  } else if (state.startsWith("analytics")) {
    const values =
      state === "analytics-off"
        ? { model: "", idleMinutes: "30", provider: "", providerMode: "prefer" as const }
        : state === "analytics-error"
          ? { model: "qwen4", idleMinutes: "5", provider: "Deep Infra", providerMode: "only" as const }
          : { model: "qwen/qwen4-35b-a3b", idleMinutes: "30", provider: "deepinfra", providerMode: "prefer" as const };
    page = (
      <AnalyticsSettingsTemplate
        texts={c.analytics}
        hrefs={hrefs}
        values={values}
        errors={state === "analytics-error" ? { model: c.sample.modelInvalid, idleMinutes: c.sample.idleInvalid } : undefined}
        modelsUrl={MODELS_URL}
        providersUrl={state === "analytics-off" ? undefined : PROVIDERS_URL}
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
