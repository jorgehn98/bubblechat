import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";

import { listAudit } from "@/platform/audit";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ForbiddenError, InvalidInputError, type Scope } from "@/platform/domain";
import { validateTargetUrl } from "@/platform/outbound";

import {
  getSettings,
  internalHosts,
  panelBranding,
  panelLogo,
  removePanelLogo,
  setPanelLogo,
  sourceUrl,
  updateSettings,
} from ".";

const url = inject("testDatabaseUrl");

const admin: Scope = { kind: "admin", userId: "00000000-0000-4000-8000-0000000000a1" };
const client: Scope = { kind: "client", userId: "00000000-0000-4000-8000-0000000000c1", clientId: "00000000-0000-4000-8000-0000000000c2" };

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

beforeAll(() => runMigrations(url));
beforeEach(async () => {
  await getDb().execute(sql`delete from ins_settings`);
  await getDb().execute(sql`delete from plt_audit_log where subject_type = 'instance.settings'`);
});
afterAll(() => closeDb());

const instanceAudit = async () =>
  (await listAudit({ limit: 50 })).items
    .filter((entry) => entry.subject.type === "instance.settings")
    .map((entry) => ({ actor: entry.actor.id, ...entry.change }))
    .toReversed();

describe("instance settings", () => {
  it("reads the defaults while no settings were saved", async () => {
    expect(await panelBranding()).toEqual({ name: "BubbleChat", accent: null, logoVersion: null });
    expect(await sourceUrl()).toBe("https://github.com/jorgehn98/bubblechat");
    expect(await internalHosts()).toEqual([]);
    expect(await panelLogo()).toBeNull();
    expect(await getSettings(admin)).toEqual({ panelName: null, accent: null, sourceUrl: null, internalHosts: [], hasLogo: false });
  });

  it("saves normalised values, records the changed fields and restores defaults with null", async () => {
    await updateSettings(admin, {
      panelName: "  Acme Chat ",
      accent: "#AABBCC",
      sourceUrl: "https://git.example.com/acme/bubblechat",
      internalHosts: ["N8N", "n8n", "10.0.0.5", "api.internal.example"],
    });
    expect(await getSettings(admin)).toEqual({
      panelName: "Acme Chat",
      accent: "#aabbcc",
      sourceUrl: "https://git.example.com/acme/bubblechat",
      internalHosts: ["n8n", "10.0.0.5", "api.internal.example"],
      hasLogo: false,
    });
    expect(await panelBranding()).toEqual({ name: "Acme Chat", accent: "#aabbcc", logoVersion: null });
    expect(await internalHosts()).toEqual(["n8n", "10.0.0.5", "api.internal.example"]);

    // Unchanged values are not recorded; an empty change records nothing.
    await updateSettings(admin, { panelName: "Acme Chat", accent: null });
    await updateSettings(admin, { panelName: "Acme Chat" });
    await updateSettings(admin, { sourceUrl: null, internalHosts: null });
    expect(await sourceUrl()).toBe("https://github.com/jorgehn98/bubblechat");
    expect((await getSettings(admin)).internalHosts).toEqual([]);
    expect(await internalHosts()).toEqual([]);

    const hosts = ["n8n", "10.0.0.5", "api.internal.example"];
    expect(await instanceAudit()).toEqual([
      { actor: admin.userId, action: "instance.settings_update", fields: ["panelName", "accent", "sourceUrl", "internalHosts"], hostsAdded: hosts },
      { actor: admin.userId, action: "instance.settings_update", fields: ["accent"] },
      { actor: admin.userId, action: "instance.settings_update", fields: ["sourceUrl", "internalHosts"], hostsRemoved: hosts },
    ]);
  });

  it("records which internal hosts each change added and removed, underscores included", async () => {
    await updateSettings(admin, { internalHosts: ["N8N_App", "10.0.0.5"] });
    expect(await internalHosts()).toEqual(["n8n_app", "10.0.0.5"]);
    await updateSettings(admin, { internalHosts: ["10.0.0.5", "FD00:0:0::1"] });
    // The same hosts in another order: a change, with nothing added or removed.
    await updateSettings(admin, { internalHosts: ["fd00::1", "10.0.0.5"] });
    // A change of something else says nothing about the hosts.
    await updateSettings(admin, { panelName: "Acme" });
    // A refused list changes and records nothing.
    await expect(updateSettings(admin, { internalHosts: ["db_1", "169.254.169.254"] })).rejects.toThrow(InvalidInputError);

    const entry = { actor: admin.userId, action: "instance.settings_update" };
    expect(await instanceAudit()).toEqual([
      { ...entry, fields: ["internalHosts"], hostsAdded: ["n8n_app", "10.0.0.5"] },
      { ...entry, fields: ["internalHosts"], hostsAdded: ["fd00::1"], hostsRemoved: ["n8n_app"] },
      { ...entry, fields: ["internalHosts"] },
      { ...entry, fields: ["panelName"] },
    ]);
  });

  // The stored canonical forms are the ones platform/outbound matches against a URL's host.
  it("stores hosts in the form outbound matches", async () => {
    await updateSettings(admin, { internalHosts: ["N8N", "10.0.0.5", "FD00:0:0::1"] });
    const hosts = await internalHosts();
    const outcome = (target: string) => {
      try {
        validateTargetUrl(target, hosts);
        return "allowed";
      } catch (error) {
        return (error as Error).message;
      }
    };
    expect(
      Object.fromEntries(
        [
          "http://n8n:5678/webhook/x",
          "http://N8N/x",
          "http://10.0.0.5/",
          "http://[fd00::1]:8080/",
          "http://n8n.example.com/",
          "http://n8n./",
          "http://10.0.0.6/",
        ].map((target) => [target, outcome(target)]),
      ),
    ).toEqual({
      "http://n8n:5678/webhook/x": "allowed",
      "http://N8N/x": "allowed",
      "http://10.0.0.5/": "allowed",
      "http://[fd00::1]:8080/": "allowed",
      "http://n8n.example.com/": "invalid_url",
      "http://n8n./": "invalid_url",
      "http://10.0.0.6/": "invalid_url",
    });
  });

  it("records nothing when restoring hosts that are already the default", async () => {
    await updateSettings(admin, { internalHosts: null });
    await updateSettings(admin, { internalHosts: [] });
    expect(await instanceAudit()).toEqual([]);
  });

  it("stores IPv6 hosts in canonical form", async () => {
    await updateSettings(admin, { internalHosts: ["FD00:0:0::1", "fd00::1"] });
    expect((await getSettings(admin)).internalHosts).toEqual(["fd00::1"]);
    expect(await internalHosts()).toEqual(["fd00::1"]);
  });

  it.each([
    [{ internalHosts: ["2130706433"] }, { "internalHosts.0": "invalid" }],
    [{ internalHosts: ["0x7f000001"] }, { "internalHosts.0": "invalid" }],
    [{ internalHosts: ["10.0.0.256"] }, { "internalHosts.0": "invalid" }],
    [{ accent: "red" }, { accent: "invalid" }],
    [{ accent: "#abcd" }, { accent: "invalid" }],
    [{ panelName: " " }, { panelName: "required" }],
    [{ sourceUrl: "http://git.example.com/repo" }, { sourceUrl: "invalid" }],
    [{ sourceUrl: "https://user:pw@git.example.com/repo" }, { sourceUrl: "invalid" }],
    [{ sourceUrl: "javascript:alert(1)" }, { sourceUrl: "invalid" }],
    [{ sourceUrl: `https://example.com/${"a".repeat(2048)}` }, { sourceUrl: "too_long" }],
    [{ internalHosts: ["http://n8n"] }, { "internalHosts.0": "invalid" }],
    [{ internalHosts: ["n8n:5678"] }, { "internalHosts.0": "invalid" }],
    [{ internalHosts: ["ok.example", "a/b"] }, { "internalHosts.1": "invalid" }],
    [{ internalHosts: Array.from({ length: 33 }, (_, i) => `h${i}`) }, { internalHosts: "too_many" }],
    [{ internalHosts: ["n8n", "169.254.169.254"] }, { "internalHosts.1": "reserved" }],
    [{ internalHosts: ["0.0.0.0"] }, { "internalHosts.0": "reserved" }],
    [{ internalHosts: ["::"] }, { "internalHosts.0": "reserved" }],
    [{ internalHosts: ["::FFFF:169.254.169.254"] }, { "internalHosts.0": "reserved" }],
    [{ internalHosts: ["Metadata.Google.Internal"] }, { "internalHosts.0": "reserved" }],
  ])("rejects %j", async (patch, fields) => {
    const error = await updateSettings(admin, patch).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InvalidInputError);
    expect((error as InvalidInputError).fields).toEqual(fields);
    expect(await instanceAudit()).toEqual([]);
  });

  it("stores a logo checked by its bytes, versions it and removes it", async () => {
    await setPanelLogo(admin, { bytes: png, type: "image/png" });
    const { logoVersion } = await panelBranding();
    expect(logoVersion).toMatch(/^\d+$/);
    // The bytes and the version come from one read, so a URL's version always names these bytes.
    expect(await panelLogo()).toEqual({ bytes: png, type: "image/png", version: logoVersion });
    expect((await getSettings(admin)).hasLogo).toBe(true);

    await setPanelLogo(admin, { bytes: png, type: "image/png" });
    expect((await panelBranding()).logoVersion).not.toBe(logoVersion);

    await removePanelLogo(admin);
    await removePanelLogo(admin);
    expect(await panelLogo()).toBeNull();
    expect((await instanceAudit()).map((entry) => entry.action)).toEqual(["instance.logo_set", "instance.logo_set", "instance.logo_remove"]);
  });

  it.each([
    [{ bytes: new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"), type: "image/svg+xml" }, "unsupported_type"],
    [{ bytes: png, type: "image/jpeg" }, "type_mismatch"],
    [{ bytes: new TextEncoder().encode("<svg/>"), type: "image/png" }, "type_mismatch"],
    [{ bytes: new Uint8Array([...png, ...new Uint8Array(256 * 1024)]), type: "image/png" }, "too_large"],
    [{ bytes: new Uint8Array(), type: "image/png" }, "required"],
  ])("rejects a logo (%#)", async (logo, code) => {
    const error = await setPanelLogo(admin, logo).catch((e: unknown) => e);
    expect((error as InvalidInputError).fields).toEqual({ logo: code });
    expect(await panelLogo()).toBeNull();
  });

  it("refuses every command and the settings read to a client scope", async () => {
    await expect(getSettings(client)).rejects.toThrow(ForbiddenError);
    await expect(updateSettings(client, { panelName: "Mine" })).rejects.toThrow(ForbiddenError);
    await expect(setPanelLogo(client, { bytes: png, type: "image/png" })).rejects.toThrow(ForbiddenError);
    await expect(removePanelLogo(client)).rejects.toThrow(ForbiddenError);
    expect(await panelBranding()).toEqual({ name: "BubbleChat", accent: null, logoVersion: null });
  });
});