// Sample data of the client detail template page. Fictional names only
// ("(muestra)", @example.com); dates preformatted as the platform i18n would.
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
