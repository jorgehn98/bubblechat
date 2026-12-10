// Sample data of the clients template page. Fictional names only ("(muestra)"),
// dates preformatted as the platform i18n would.
import type { ClientRow } from "@/ui/templates/clients/ClientsListTemplate";

import type { Lang } from "../../_copy";
import { count } from "../../_sample";

const CLIENT_PAGE = "/dev/ui/templates/client";

const created: Record<Lang, string[]> = {
  es: ["12 mar 2026", "4 jun 2026", "19 sept 2026", "2 nov 2026", "8 ene 2026"],
  en: ["12 Mar 2026", "4 Jun 2026", "19 Sept 2026", "2 Nov 2026", "8 Jan 2026"],
};

export function clientRows(lang: Lang, clientHref: (path: string) => string): ClientRow[] {
  const dates = created[lang];
  return [
    { id: "alameda", name: "Ciclos Alameda", coat: "#6b21a8", bots: ["Faro"], users: 3, conversations30d: 53, created: dates[0]! },
    {
      id: "ribera",
      name: "Panadería Ribera (muestra)",
      coat: "#b45309",
      bots: ["Mostrador", "Encargos"],
      users: 2,
      conversations30d: 112,
      created: dates[1]!,
    },
    { id: "sol", name: "Clínica Dental Sol (muestra)", coat: "#0f766e", bots: ["Recepción"], users: 1, conversations30d: 64, created: dates[2]! },
    {
      id: "orbe",
      name: "Talleres Orbe (muestra)",
      coat: "#4338ca",
      bots: ["Citas", "Recambios", "Flotas"],
      users: 4,
      conversations30d: 0,
      created: dates[3]!,
    },
    { id: "brisa", name: "Estudio Brisa (muestra)", coat: "#9d174d", bots: [], users: 1, conversations30d: 0, created: dates[4]! },
  ].map((row) => ({
    ...row,
    users: count(lang, row.users),
    conversations30d: count(lang, row.conversations30d),
    href: clientHref(CLIENT_PAGE),
    status: row.id === "brisa" ? ("archived" as const) : ("active" as const),
  }));
}

export const search = { noMatch: "alamedera", invalidCoat: "#6b21a", name: "Ciclos Alameda" };
