// Internal hosts (the only exception to the SSRF policy) are stored and edited
// here; `internalHosts` is read by the cores that call out (leads, later tools),
// which pass the list to `platform/outbound`: the platform never imports cores.
export {
  getSettings,
  internalHosts,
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