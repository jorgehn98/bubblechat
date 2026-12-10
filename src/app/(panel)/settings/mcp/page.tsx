import type { Metadata } from "next";

import { getLocale } from "@/app/_chrome/chrome";
import { listMcpTokens, MCP_TOKEN_LIMITS } from "@/cores/access";
import { getEnv } from "@/platform/config/env";
import { dictionary } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { requireAdmin } from "../../_auth/access";
import { ago, mediumDate } from "../../_billing/format";
import { PanelShell } from "../../_shell/PanelShell";
import { SETTINGS_HREFS } from "../_hrefs";
import { createMcpTokenAction, revokeMcpTokenAction } from "./actions";
import { McpAccessScreen } from "./McpAccessScreen";

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: `${m.settingsFrame.tabs.mcp} · ${m.settingsFrame.title}` };
}

export default async function McpAccessPage() {
  const signed = await requireAdmin();
  const [tokens, locale] = await Promise.all([listMcpTokens(signed.scope), getLocale()]);
  const m = dictionary(locale);
  const t = m.mcpAccess.form;
  const now = new Date();
  const max = MCP_TOKEN_LIMITS.active;

  return (
    <PanelShell signed={signed} section="settings" path="/settings/mcp">
      <McpAccessScreen
        texts={{ frame: m.settingsFrame, ...t, create: { ...t.create, limit: fill(t.create.limit, { max: String(max) }) } }}
        hrefs={SETTINGS_HREFS}
        tokens={tokens.map((token) => ({
          id: token.id,
          name: token.name,
          prefix: token.prefix,
          personalData: token.personalData,
          status: token.status,
          created: mediumDate(locale, token.createdAt),
          lastUsed: token.lastUsedAt === null ? null : ago(locale, token.lastUsedAt, now),
          expires: token.expiresAt === null ? null : mediumDate(locale, token.expiresAt),
        }))}
        limitReached={tokens.filter((token) => token.status === "active").length >= max}
        endpoint={`${getEnv().BUBBLECHAT_PUBLIC_URL}/api/mcp`}
        create={createMcpTokenAction}
        revoke={revokeMcpTokenAction}
      />
    </PanelShell>
  );
}
