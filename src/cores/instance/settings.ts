import { eq, sql } from "drizzle-orm";

import { record } from "@/platform/audit";
import { getDb, type Executor } from "@/platform/db";
import { actorOf, assertAdmin, parseInput, type Scope } from "@/platform/domain";

import { DEFAULT_PANEL_NAME, DEFAULT_SOURCE_URL, settingsPatchSchema, validateLogo, type SettingsPatch } from "./internal/rules";
import { insSettings } from "./schema";

const SUBJECT = { type: "instance.settings", id: "1" } as const;
const ROW = eq(insSettings.id, 1);

export interface InstanceSettings {
  /** Null means the default (BubbleChat). */
  panelName: string | null;
  /** `#rrggbb`, or null for the accent of the design tokens. */
  accent: string | null;
  /** Null means the default repository. */
  sourceUrl: string | null;
  internalHosts: string[];
  hasLogo: boolean;
}

export interface PanelBranding {
  name: string;
  accent: string | null;
  /** Changes whenever the logo does, for cache-busting its URL; null without a logo. */
  logoVersion: string | null;
}

const editable = {
  panelName: insSettings.panelName,
  accent: insSettings.accent,
  sourceUrl: insSettings.sourceUrl,
  internalHosts: insSettings.internalHosts,
  hasLogo: sql<boolean>`${insSettings.logo} is not null`,
};

/** Locks the settings row for a command, creating it with every default if it does not exist yet. */
async function lockRow(tx: Executor): Promise<InstanceSettings> {
  await tx.insert(insSettings).values({ id: 1 }).onConflictDoNothing();
  const [row] = await tx.select(editable).from(insSettings).where(ROW).for("update");
  if (!row) throw new Error("ins_settings row missing after insert");
  return row;
}

export async function getSettings(scope: Scope): Promise<InstanceSettings> {
  assertAdmin(scope);
  const [row] = await getDb().select(editable).from(insSettings).where(ROW);
  return row ?? { panelName: null, accent: null, sourceUrl: null, internalHosts: [], hasLogo: false };
}

/**
 * Changes the given fields; null restores a field's default. Records the names of the fields that
 * changed and, for the internal hosts, which ones were added and removed: they open the SSRF policy.
 */
export async function updateSettings(scope: Scope, patch: SettingsPatch): Promise<void> {
  assertAdmin(scope);
  const values = parseInput(settingsPatchSchema, patch);
  await getDb().transaction(async (tx) => {
    const current = await lockRow(tx);
    const changed = (Object.keys(values) as (keyof typeof values)[]).filter(
      (field) => values[field] !== undefined && JSON.stringify(values[field]) !== JSON.stringify(current[field]),
    );
    if (changed.length === 0) return;
    await tx
      .update(insSettings)
      .set({
        ...Object.fromEntries(changed.map((field) => [field, values[field]])),
        updatedAt: sql`now()`,
      })
      .where(ROW);
    const hosts = values.internalHosts ?? current.internalHosts;
    await record(
      actorOf(scope),
      SUBJECT,
      {
        action: "instance.settings_update",
        fields: changed,
        hostsAdded: hosts.filter((host) => !current.internalHosts.includes(host)),
        hostsRemoved: current.internalHosts.filter((host) => !hosts.includes(host)),
      },
      tx,
    );
  });
}

/** Replaces the panel logo: PNG, JPEG or WebP up to 256 KB, checked by its bytes and not only its declared type. */
export async function setPanelLogo(scope: Scope, logo: { bytes: Uint8Array; type: string }): Promise<void> {
  assertAdmin(scope);
  const { bytes, type } = validateLogo(logo);
  await getDb().transaction(async (tx) => {
    await lockRow(tx);
    await tx
      .update(insSettings)
      .set({ logo: bytes, logoType: type, logoUpdatedAt: sql`clock_timestamp()`, updatedAt: sql`now()` })
      .where(ROW);
    await record(actorOf(scope), SUBJECT, { action: "instance.logo_set", fields: ["logo"] }, tx);
  });
}

export async function removePanelLogo(scope: Scope): Promise<void> {
  assertAdmin(scope);
  await getDb().transaction(async (tx) => {
    const current = await lockRow(tx);
    if (!current.hasLogo) return;
    await tx
      .update(insSettings)
      .set({ logo: null, logoType: null, logoUpdatedAt: null, updatedAt: sql`now()` })
      .where(ROW);
    await record(actorOf(scope), SUBJECT, { action: "instance.logo_remove", fields: ["logo"] }, tx);
  });
}

/** Name, accent and logo version for every panel page, the sign-in page included (no scope needed). */
export async function panelBranding(): Promise<PanelBranding> {
  const [row] = await getDb()
    .select({ name: insSettings.panelName, accent: insSettings.accent, logoUpdatedAt: insSettings.logoUpdatedAt })
    .from(insSettings)
    .where(ROW);
  return {
    name: row?.name ?? DEFAULT_PANEL_NAME,
    accent: row?.accent ?? null,
    logoVersion: row?.logoUpdatedAt ? logoVersion(row.logoUpdatedAt) : null,
  };
}

/**
 * The logo for its public route, or null without a logo. `version` is panelBranding's
 * logoVersion read from the same row, so it always names these bytes.
 */
export async function panelLogo(): Promise<{ bytes: Uint8Array; type: string; version: string } | null> {
  const [row] = await getDb()
    .select({ bytes: insSettings.logo, type: insSettings.logoType, updatedAt: insSettings.logoUpdatedAt })
    .from(insSettings)
    .where(ROW);
  return row?.bytes && row.type && row.updatedAt ? { bytes: row.bytes, type: row.type, version: logoVersion(row.updatedAt) } : null;
}

const logoVersion = (updatedAt: Date) => String(updatedAt.getTime());

/** Where /source links to: the configured repository or the default one. */
export async function sourceUrl(): Promise<string> {
  const [row] = await getDb().select({ url: insSettings.sourceUrl }).from(insSettings).where(ROW);
  return row?.url ?? DEFAULT_SOURCE_URL;
}

/**
 * The hosts the admin allows outbound calls to reach despite the SSRF policy, for
 * the cores that call out (leads, tools), which pass them to `platform/outbound`.
 * No scope: like `sourceUrl`, it is read by server code, never sent to a browser.
 */
export async function internalHosts(): Promise<string[]> {
  const [row] = await getDb().select({ hosts: insSettings.internalHosts }).from(insSettings).where(ROW);
  // Already canonical when saved; lowercase only here, `platform/outbound` normalises the rest.
  return (row?.hosts ?? []).map((host) => host.toLowerCase());
}