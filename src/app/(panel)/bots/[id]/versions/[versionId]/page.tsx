import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getAgentSettings, getAgentVersion, getBot, type AgentSettings } from "@/cores/bots";
import { dictionary } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { requireAdmin } from "../../../../_auth/access";
import { dateTimeFormat } from "../../../../_dates";
import { PanelShell } from "../../../../_shell/PanelShell";
import { restoreVersionAction } from "../actions";
import { actorLabel, actorNames, AGENT_FIELDS, fieldLabel, formatProvider, formatValue, originLabel, type AgentFieldKey } from "../_labels";
import { diffPrompt } from "../_diff";
import { VersionDetailScreen } from "./VersionDetailScreen";

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: m.bots.versions.detail.metaTitle };
}

/** One agent configuration version of a bot, compared with the current one. Admin only: a client user gets a 404. */
export default async function BotVersionPage({ params }: { params: Promise<{ id: string; versionId: string }> }) {
  const signed = await requireAdmin();
  const { id, versionId } = await params;
  const { scope } = signed;
  const [locale, bot, version, current] = await Promise.all([
    getLocale(),
    getBot(scope, id),
    getAgentVersion(scope, id, versionId),
    getAgentSettings(scope, id),
  ]);
  if (bot === null || version === null || current === null) notFound();
  const m = dictionary(locale);
  const t = m.bots.versions;
  const d = t.detail;
  const names = await actorNames(scope, [version.actor]);
  const time = dateTimeFormat(locale);
  const formattedTime = time.format(version.createdAt);
  const changedKeys = AGENT_FIELDS.filter((field) => JSON.stringify(version.settings[field]) !== JSON.stringify(current[field]));
  const matchesCurrent = changedKeys.length === 0;
  const promptChanged = changedKeys.includes("systemPrompt");
  const promptDiff = promptChanged ? diffPrompt(current.systemPrompt, version.settings.systemPrompt) : { lines: [], fallback: false };
  const compareFields = AGENT_FIELDS.filter((field) => field !== "systemPrompt" && field !== "providerOnly");
  const providerChanged = changedKeys.includes("provider") || changedKeys.includes("providerOnly");
  const fieldChanged = (field: AgentFieldKey) => changedKeys.includes(field) || (field === "provider" && providerChanged);
  const displayValue = (field: AgentFieldKey, settings: AgentSettings) =>
    field === "provider" ? formatProvider(m, settings.provider, settings.providerOnly) : formatValue(m, field, settings[field]);
  const changedRows = compareFields
    .filter(fieldChanged)
    .map((field) => ({
      key: field,
      label: fieldLabel(m, field),
      current: displayValue(field, current),
      version: displayValue(field, version.settings),
    }));
  const fields = compareFields.map((field) => ({
    key: field,
    label: fieldLabel(m, field),
    value: displayValue(field, version.settings),
    changed: fieldChanged(field),
  }));
  const changedFieldLabels = compareFields.filter(fieldChanged).map((field) => fieldLabel(m, field));

  return (
    <PanelShell signed={signed} section="bots" path={`/bots/${bot.id}/versions/${version.id}`}>
      <VersionDetailScreen
        title={fill(d.title, { time: formattedTime })}
        subtitle={fill(t.subtitle, { bot: bot.name })}
        backHref={`/bots/${bot.id}/versions`}
        backLabel={t.backToList}
        time={formattedTime}
        dateTime={version.createdAt.toISOString()}
        actor={actorLabel(version.actor, names, m)}
        origin={originLabel(m, version.origin)}
        matchesCurrent={matchesCurrent}
        changedFields={changedFieldLabels}
        changedRows={changedRows}
        fields={fields}
        promptChanged={promptChanged}
        promptFull={version.settings.systemPrompt}
        promptDiff={promptDiff.lines}
        diffFallback={promptDiff.fallback}
        texts={d}
        action={restoreVersionAction.bind(null, bot.id, version.id)}
      />
    </PanelShell>
  );
}
