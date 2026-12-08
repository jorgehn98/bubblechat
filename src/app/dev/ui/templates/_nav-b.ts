// Navigation of the writer-B template pages (bots, bot, appearance,
// conversations, transcript). Copied from shell/page.tsx, plus a
// "Conversaciones" entry for the admin, which stage 1 needs. Stage 2 adds
// the client's "Contactos" and "Conocimiento" pages; the admin reaches them
// from the bot's tabs.
import type { IconName } from "@/ui/icons/Icon";
import type { NavItem } from "@/ui/shell/AppShell";

import { copy } from "../_copy";
import type { Lang } from "../_copy";

export type Role = "admin" | "client";
export type AdminKey = "clients" | "bots" | "conversations" | "errors" | "billing" | "tools" | "settings";
export type ClientKey = "home" | "conversations" | "contacts" | "unanswered" | "knowledge" | "appearances" | "billing";

const T = "/dev/ui/templates";
const conversationsLabel = { es: "Conversaciones", en: "Conversations" };
const conversationsTab = { es: "Charlas", en: "Chats" };

/** Gallery targets; the rest are placeholders. Each href gets the gallery parameters and a ?state=. */
const ADMIN: Array<[AdminKey, IconName, string, string?]> = [
  ["clients", "users", `${T}/clients`],
  ["bots", "bot", `${T}/bots`, "admin"],
  ["conversations", "chat", `${T}/conversations`, "admin"],
  ["errors", "alert", "#errors"],
  ["billing", "receipt", "#billing"],
  ["tools", "plug", "#tools"],
  ["settings", "gear", "#settings"],
];

const CLIENT: Array<[ClientKey, IconName, string, string?]> = [
  ["home", "home", `${T}/bot`, "client"],
  ["conversations", "chat", `${T}/conversations`, "client"],
  ["contacts", "contact", `${T}/contacts`, "client"],
  ["unanswered", "question", "#unanswered"],
  ["knowledge", "book", `${T}/knowledge`, "client"],
  ["appearances", "hanger", `${T}/appearance`, "client"],
  ["billing", "receipt", "#billing"],
];

export function navFor(
  role: Role,
  lang: Lang,
  current: string,
  href: (path: string, state?: string) => string,
): { nav: NavItem[]; mobileTabs: NavItem[] } {
  const s = copy[lang].shell;
  const link = (path: string, state?: string) => (path.startsWith("#") ? path : href(path, state));
  if (role === "admin") {
    const [clients, bots, errors, billing, tools, settings] = s.admin.nav;
    const labels = [clients, bots, conversationsLabel[lang], errors, billing, tools, settings];
    const nav = ADMIN.map(([key, icon, path, state], i): NavItem => ({
      href: link(path, state),
      label: labels[i]!,
      icon,
      current: key === current,
      count: key === "errors" ? { value: 3, tone: "danger", label: s.admin.errors(3) } : undefined,
    }));
    const [tClients, tBots, tErrors] = s.admin.tabs;
    const short = [tClients, tBots, conversationsTab[lang], tErrors];
    return { nav, mobileTabs: [0, 1, 2, 3].map((i) => ({ ...nav[i]!, label: short[i]! })) };
  }
  const nav = CLIENT.map(([key, icon, path, state], i): NavItem => ({
    href: link(path, state),
    label: s.client.nav[i]!,
    icon,
    current: key === current,
    count: key === "unanswered" ? { value: 2, tone: "warn", label: s.client.pending(2) } : undefined,
  }));
  return { nav, mobileTabs: [0, 1, 2, 3].map((i) => ({ ...nav[i]!, label: s.client.tabs[i]! })) };
}
