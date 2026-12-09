// Sample data of the client detail template page. Fictional names only
// ("(muestra)", @example.com); dates preformatted as the platform i18n would.
import type { ClientAccount } from "@/cores/models";
import type { ClientBotRow, ClientUserRow } from "@/ui/templates/client/ClientDetailTemplate";

import type { Lang } from "../../_copy";
import { sample } from "../../_sample";

export const client = { name: sample.client.name, coat: sample.client.coat };

const lastAccess: Record<Lang, [string, string]> = {
  es: ["hoy, 09:20", "2 oct 2026"],
  en: ["today, 09:20", "2 Oct 2026"],
};

export function users(lang: Lang): ClientUserRow[] {
  const [today, october] = lastAccess[lang];
  return [
    { id: "marta", name: "Marta (muestra)", email: "marta@example.com", status: "active", lastAccess: today },
    { id: "jon", name: "Jon (muestra)", email: "jon@example.com", status: "temporary", lastAccess: null },
    { id: "lucia", name: "Lucía (muestra)", email: "lucia@example.com", status: "disabled", lastAccess: october },
  ];
}

export const bots: ClientBotRow[] = [
  {
    id: "faro",
    name: sample.bot,
    href: "/dev/ui/templates/bot",
    status: "active",
    appearances: sample.appearances.map((a) => ({ id: a.name, name: a.name, coat: a.coat })),
  },
];

/** Shown once, right after the user is created. Not a real secret. */
export const oneTime = { email: "jon@example.com", password: "faro-7Kq9-tz42" }; // gitleaks:allow (sample)

const account = { workspaceId: "ws_8Hk2q", workspaceSlug: "bc-lumbre-norte", keyLabel: "sk-or-v1-3f2...a9c", lastErrorCode: null, updatedAt: null, managementAvailable: true };

/** The OpenRouter card in each of its states, as `clientAccount` reads it: never a key, only its obfuscated label. */
export const accounts = {
  "or-pending": { ...account, source: "managed", status: "pending", workspaceId: null, keyLabel: null },
  "or-ready": { ...account, source: "managed", status: "ready" },
  "or-failed": { ...account, source: "managed", status: "failed", workspaceId: null, keyLabel: null, lastErrorCode: "workspace_forbidden" },
  "or-enable-failed": { ...account, source: "managed", status: "disabled", lastErrorCode: "enable_failed" },
  "or-disabled": { ...account, source: "managed", status: "disabled" },
  "or-manual": { ...account, source: "manual", status: "ready", workspaceSlug: null, workspaceId: null, keyLabel: "sk-or-v1-b71...04e" },
  "or-instance": { ...account, source: "instance", status: null, workspaceId: null, workspaceSlug: null, keyLabel: null, managementAvailable: false },
} as const satisfies Record<string, ClientAccount>;
