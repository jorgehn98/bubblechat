// Admin and client navigation of the template gallery pages, copied from
// shell/page.tsx. Gallery hrefs where a template page exists, anchors otherwise.
import type { NavItem } from "@/ui/shell/AppShell";

import type { GalleryContext } from "../_context";
import { sample } from "../_sample";

type Nav = { nav: NavItem[]; mobileTabs: NavItem[] };

const ADMIN = [
  ["users", "/dev/ui/templates/clients"],
  ["bot", "/dev/ui/templates/bots"],
  ["alert", "/dev/ui/templates/activity"],
  ["shield", "/dev/ui/templates/privacy"],
  ["receipt", "#receipt"],
  ["plug", "#plug"],
  ["gear", "#gear"],
] as const;

/** `current` is the index of the current item (0 = Clientes). */
export function adminNav(ctx: GalleryContext, current: number): Nav {
  const s = ctx.t.shell;
  const counts: Array<NavItem["count"]> = [
    undefined,
    { value: sample.totals.bots, tone: "neutral", label: s.admin.bots(sample.totals.bots) },
    { value: sample.totals.errors, tone: "danger", label: s.admin.errors(sample.totals.errors) },
  ];
  const nav: NavItem[] = s.admin.nav.map((label, i) => {
    const [icon, href] = ADMIN[i]!;
    return { href: href.startsWith("/") ? ctx.href({}, href) : href, label, icon, current: i === current, count: counts[i] };
  });
  return { nav, mobileTabs: [0, 1, 2, 3].map((i) => ({ ...nav[i]!, label: s.admin.tabs[i]! })) };
}

const CLIENT = ["home", "chat", "contact", "question", "book", "hanger", "receipt"] as const;
/** Client items with a gallery page (Contactos, Conocimiento), shown in their client state. */
const CLIENT_PAGES: Partial<Record<number, string>> = {
  2: "/dev/ui/templates/contacts",
  4: "/dev/ui/templates/knowledge",
};

/** `current` is the index of the current item (0 = Inicio). */
export function clientNav(ctx: GalleryContext, current: number): Nav {
  const s = ctx.t.shell;
  const nav: NavItem[] = s.client.nav.map((label, i) => ({
    href: CLIENT_PAGES[i] === undefined ? `#${CLIENT[i]}` : ctx.href({ state: "client" }, CLIENT_PAGES[i]),
    label,
    icon: CLIENT[i]!,
    current: i === current,
    count:
      i === 3
        ? { value: sample.kpis7d.unanswered, tone: "warn", label: s.client.pending(sample.kpis7d.unanswered) }
        : undefined,
  }));
  return { nav, mobileTabs: [0, 1, 2, 3].map((i) => ({ ...nav[i]!, label: s.client.tabs[i]! })) };
}
