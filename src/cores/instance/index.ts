// Internal hosts (the only exception to the SSRF policy) are stored and edited
// here; their read channel arrives with the tools stage, its first consumer.
export {
  getSettings,
  panelBranding,
  panelLogo,
  removePanelLogo,
  setPanelLogo,
  sourceUrl,
  updateSettings,
  type InstanceSettings,
  type PanelBranding,
} from "./settings";
export type { SettingsPatch } from "./internal/rules";