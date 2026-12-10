import type { SettingsHrefs } from "@/ui/templates/settings/SettingsFrame";

/** The tabs of Ajustes. */
export const SETTINGS_HREFS: SettingsHrefs & { mcp: string } = {
  general: "/settings",
  billing: "/settings/billing",
  railway: "/settings/railway",
  analytics: "/settings/analytics",
  mcp: "/settings/mcp",
};
