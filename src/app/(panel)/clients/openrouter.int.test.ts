import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as AccessModule from "@/cores/access";
import { revokeClientSessions } from "@/cores/access";
import { createClient } from "@/cores/clients";
import { clientAccount, provisionClientAccount, setManualKey } from "@/cores/models";
import type * as ModelsModule from "@/cores/models";
import { encrypt } from "@/platform/crypto";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { DomainError, type Scope } from "@/platform/domain";

import { clientAction } from "./[id]/actions";
import { createClientAction } from "./actions";

// The actions only need who is asking, the locale and a way to leave the page: the cores are real, and
// OpenRouter is a local server that only knows `GET /key`. The instance has no management key, so it makes no accounts.
const admin: Scope = { kind: "admin", userId: randomUUID() };
vi.mock("../_auth/access", () => ({ requireAdmin: async () => ({ scope: admin }) }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));
vi.mock("next/cache", () => ({ refresh: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/cores/models", async (importOriginal) => {
  const actual = await importOriginal<typeof ModelsModule>();
  return {
    ...actual,
    provisionClientAccount: vi.fn<typeof actual.provisionClientAccount>(actual.provisionClientAccount),
    setManualKey: vi.fn<typeof actual.setManualKey>(actual.setManualKey),
  };
});
vi.mock("@/cores/access", async (importOriginal) => {
  const actual = await importOriginal<typeof AccessModule>();
  return { ...actual, revokeClientSessions: vi.fn<typeof actual.revokeClientSessions>(actual.revokeClientSessions) };
});

const PASTED_KEY = "sk-or-v1-pasted-secret-0123456789abcdef";
/** Authorization headers the stand-in received, and whether it accepts the pasted key. */
const asked: Array<string | undefined> = [];
let accepts = false;
let server: Server;

beforeAll(async () => {
  server = createServer((req, res) => {
    asked.push(req.headers.authorization);
    const ok = accepts && req.headers.authorization === `Bearer ${PASTED_KEY}`;
    const body = ok
      ? { data: { label: "sk-or-v1-abc...xyz", is_management_key: false, is_provisioning_key: false, workspace_id: "ws_9", limit: null, usage: 0 } }
      : { error: { code: 401, message: "No auth credentials found" } };
    res.writeHead(ok ? 200 : 401, { "content-type": "application/json" }).end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  // The environment is read once, on first use: set it before anything asks for it.
  delete process.env.OPENROUTER_MANAGEMENT_KEY;
  Object.assign(process.env, { OPENROUTER_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`, OPENROUTER_API_KEY: "sk-or-v1-instance-secret-0123456789abcdef" });
  await runMigrations(inject("testDatabaseUrl"));
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeDb();
});
beforeEach(async () => {
  asked.length = 0;
  accepts = false;
  // A key belongs to one client: every test starts with the pasted one free.
  await getDb().execute(sql`delete from mdl_client_accounts where source = 'manual'`);
});

const form = (entries: Array<[string, string]>) => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};
const act = (clientId: string, intent: string, extra: Array<[string, string]> = []) => clientAction(clientId, {}, form([["intent", intent], ...extra]));
const newClient = async () => (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;

/** An account row as the job leaves a ready managed one; the key is never decrypted by these paths. */
async function readyManaged(clientId: string) {
  await getDb().execute(
    sql`insert into mdl_client_accounts (client_id, source, status, workspace_slug, key_hash, key_label, key_enc)
        values (${clientId}, 'managed', 'ready', ${`bc-${clientId.slice(0, 8)}`}, 'hash_1', 'sk-or-v1-abc...xyz', ${encrypt("sk-or-v1-created-0123456789abcdef", `aad:${clientId}`)})`,
  );
}

describe("createClientAction", () => {
  it("creates the client, starts its account and opens it; without a management key the client keeps the instance key", async () => {
    const error = await createClientAction({}, form([["name", "Alameda"]])).catch((e: Error) => e);
    const id = (error as Error).message.replace("redirect:/clients/", "");
    expect(await clientAccount(admin, id)).toMatchObject({ source: "instance", status: null, managementAvailable: false });
    expect(vi.mocked(provisionClientAccount)).toHaveBeenLastCalledWith(admin, { clientId: id, clientName: "Alameda" });
  });

  it("still opens the new client when its account could not be started, and logs only a code", async () => {
    vi.mocked(provisionClientAccount).mockRejectedValueOnce(Object.assign(new Error("secret detail"), { code: "ECONNREFUSED" }));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = await createClientAction({}, form([["name", "Sin cuenta"]])).catch((e: Error) => e);
    expect((error as Error).message).toMatch(/^redirect:\/clients\/[0-9a-f-]{36}$/);
    expect(log.mock.calls.flat().join(" ")).not.toContain("secret detail");
    log.mockRestore();
  });
});

describe("clientAction · pasted key", () => {
  it("saves a key OpenRouter accepts, and nothing of the key comes back", async () => {
    const id = await newClient();
    accepts = true;
    const state = await act(id, "or-key", [["key", ` ${PASTED_KEY} `]]);
    expect(state.notice).toEqual({ tone: "success", text: "Key saved: the client's bots use it from now on." });
    expect(JSON.stringify(state)).not.toContain("pasted-secret");
    expect(await clientAccount(admin, id)).toMatchObject({ source: "manual", status: "ready", workspaceId: "ws_9" });
  });

  it("refuses a key OpenRouter does not accept under the key field, with the key nowhere in the answer", async () => {
    const id = await newClient();
    const state = await act(id, "or-key", [["key", PASTED_KEY]]);
    expect(state.openrouter?.errors.key).toMatch(/^OpenRouter does not accept this key/);
    expect(JSON.stringify(state)).not.toContain("pasted-secret");
    expect(await clientAccount(admin, id)).toMatchObject({ source: "instance", status: null });
    expect(asked).toEqual([`Bearer ${PASTED_KEY}`]);
  });

  it("says that a key another client already has is in use, without asking OpenRouter", async () => {
    accepts = true;
    await act(await newClient(), "or-key", [["key", PASTED_KEY]]);
    asked.length = 0;
    const state = await act(await newClient(), "or-key", [["key", PASTED_KEY]]);
    expect(state.openrouter?.errors.key).toMatch(/^That key is already in use/);
    expect(JSON.stringify(state)).not.toContain("pasted-secret");
    expect(asked).toEqual([]);
  });

  it("says what is wrong with a key that is too short before asking OpenRouter", async () => {
    const state = await act(await newClient(), "or-key", [["key", "short"]]);
    expect(state.openrouter?.errors.key).toMatch(/^That is too short/);
    expect(asked).toEqual([]);
  });
});

describe("clientAction · pasted key, refused by the store", () => {
  it("says the key could not be saved instead of failing the page, and nothing of the key comes back", async () => {
    vi.mocked(setManualKey).mockRejectedValueOnce(new DomainError("key_store_failed"));
    const state = await act(await newClient(), "or-key", [["key", PASTED_KEY]]);
    expect(state.notice).toEqual({ tone: "danger", text: "The key was accepted by OpenRouter but could not be saved. Try again in a moment." });
    expect(JSON.stringify(state)).not.toContain("pasted-secret");
  });
});

describe("clientAction · unknown client", () => {
  it.each(["or-key", "or-enable"])("%s answers not found without touching anything", async (intent) => {
    const state = await act(randomUUID(), intent, [["key", PASTED_KEY]]);
    expect(state.notice).toEqual({ tone: "danger", text: "Not found." });
    expect(asked).toEqual([]);
  });
});

describe("clientAction · workspace", () => {
  it("refuses an id that is not one, keeping what was typed", async () => {
    const state = await act(await newClient(), "or-workspace", [["workspaceId", "not an id!"]]);
    expect(state.openrouter).toEqual({ errors: { workspaceId: "Use the id of the workspace as OpenRouter shows it: letters, numbers, - _ and ." }, workspaceId: "not an id!" });
  });

  it("says the account could not be queued when the instance cannot make accounts", async () => {
    const state = await act(await newClient(), "or-workspace", [["workspaceId", "ws_by_hand-1"]]);
    expect(state.notice).toEqual({ tone: "danger", text: "The account could not be queued: its state is in the card." });
  });
});

describe("clientAction · archive and restore", () => {
  it("switch a pasted key off and on again with the client", async () => {
    const id = await newClient();
    accepts = true;
    await act(id, "or-key", [["key", PASTED_KEY]]);

    expect((await act(id, "archive")).notice).toEqual({ tone: "success", text: "Client archived: its users' sessions have ended." });
    expect((await clientAccount(admin, id)).status).toBe("disabled");
    expect((await act(id, "restore")).notice).toEqual({ tone: "success", text: "Client restored: its users have to sign in again." });
    expect((await clientAccount(admin, id)).status).toBe("ready");
  });

  it("switch the key even when ending the sessions fails, and the failure still shows", async () => {
    const id = await newClient();
    accepts = true;
    await act(id, "or-key", [["key", PASTED_KEY]]);
    vi.mocked(revokeClientSessions).mockRejectedValueOnce(new Error("sessions store down"));
    await expect(act(id, "archive")).rejects.toThrow("sessions store down");
    expect((await clientAccount(admin, id)).status).toBe("disabled");

    vi.mocked(revokeClientSessions).mockRejectedValueOnce(new Error("sessions store down"));
    await expect(act(id, "restore")).rejects.toThrow("sessions store down");
    expect((await clientAccount(admin, id)).status).toBe("ready");
  });

  it("leave a client without an account alone, with the plain notices", async () => {
    const id = await newClient();
    expect((await act(id, "archive")).notice?.text).toBe("Client archived: its users' sessions have ended.");
    expect((await act(id, "restore")).notice?.text).toBe("Client restored: its users have to sign in again.");
    expect(await clientAccount(admin, id)).toMatchObject({ source: "instance", status: null });
  });

  it("archive the client even when its key could not be switched off, and say it", async () => {
    const id = await newClient();
    await readyManaged(id);
    // No management key on this instance: OpenRouter cannot be asked.
    const archived = await act(id, "archive");
    expect(archived.notice).toEqual({
      tone: "success",
      text: "Client archived: its users' sessions have ended. The client's OpenRouter key could not be switched off: its state is in the OpenRouter tab.",
    });
    expect(await clientAccount(admin, id)).toMatchObject({ status: "disabled", lastErrorCode: "disable_failed" });

    const restored = await act(id, "restore");
    expect(restored.notice?.text).toMatch(/The client's OpenRouter key could not be switched back on/);
    expect(await clientAccount(admin, id)).toMatchObject({ status: "disabled", lastErrorCode: "enable_failed" });
    expect((await act(id, "or-enable")).notice).toEqual({ tone: "danger", text: "OpenRouter did not switch the key back on: its state is in the card." });
  });
});
