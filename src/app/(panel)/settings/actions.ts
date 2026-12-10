"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import { setDefaultBranding } from "@/cores/appearances";
import { removePanelLogo, setPanelLogo, updateSettings } from "@/cores/instance";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../_auth/access";
import { describeError, describePathErrors } from "../_errors";

export type SettingsValues = { panelName: string; accent: string; sourceUrl: string; internalHosts: string };
const FIELDS = ["panelName", "accent", "sourceUrl", "internalHosts"] as const;

export type SettingsState = {
  notice?: string;
  values?: SettingsValues;
  errors?: Partial<Record<keyof SettingsValues, string>>;
  formError?: string;
};

const orNull = (value: string) => value.trim() || null;

/** Saves the instance settings. An empty field restores its default (null in the core). */
export async function settingsAction(_previous: SettingsState, formData: FormData): Promise<SettingsState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const values = Object.fromEntries(FIELDS.map((field) => [field, String(formData.get(field) ?? "")])) as SettingsValues;
  try {
    await updateSettings(scope, {
      panelName: orNull(values.panelName),
      accent: orNull(values.accent),
      sourceUrl: orNull(values.sourceUrl),
      // One host per line; blank lines do not count.
      internalHosts: values.internalHosts.split(/\r?\n/).map((host) => host.trim()).filter(Boolean),
    });
  } catch (error) {
    const described = describeError(m, error, FIELDS);
    if (described === null) throw error;
    return { values, errors: described.fields, formError: described.form };
  }
  refresh();
  return { notice: m.settings.saved };
}

export type LogoState = { notice?: string; error?: string };

/** Uploads (intent "upload") or removes (intent "remove") the panel logo; the core checks type, bytes and size. */
export async function logoAction(_previous: LogoState, formData: FormData): Promise<LogoState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  try {
    if (formData.get("intent") === "remove") {
      await removePanelLogo(scope);
      refresh();
      return { notice: m.settings.logo.removed };
    }
    const file = formData.get("logo");
    const logo =
      file instanceof File ? { bytes: new Uint8Array(await file.arrayBuffer()), type: file.type } : { bytes: new Uint8Array(), type: "" };
    await setPanelLogo(scope, logo);
  } catch (error) {
    const described = describeError(m, error, ["logo"]);
    if (described === null) throw error;
    return { error: described.fields.logo ?? described.form };
  }
  refresh();
  return { notice: m.settings.logo.saved };
}
export type BrandingValues = { name: string; url: string };
export type BrandingState = { notice?: string; values?: BrandingValues; errors?: Partial<Record<keyof BrandingValues, string>>; formError?: string };

/** Saves the default Powered by of the widgets: a name and a link together, or both empty to restore BubbleChat's own (null in the core). */
export async function brandingAction(_previous: BrandingState, formData: FormData): Promise<BrandingState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const values: BrandingValues = { name: String(formData.get("name") ?? ""), url: String(formData.get("url") ?? "") };
  try {
    await setDefaultBranding(scope, { name: orNull(values.name), url: orNull(values.url) });
  } catch (error) {
    const described = describePathErrors(m, error, (path) =>
      path === "name" ? { key: "name", wording: "brandName" } : path === "url" ? { key: "url", wording: "brandUrl" } : undefined,
    );
    if (described === null) throw error;
    return { values, errors: described.fields, formError: described.form };
  }
  refresh();
  return { notice: m.settings.defaultBranding.saved };
}
