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
  ["gear", "/dev/ui/templates/settings"],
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
/** Client items with a gallery page, and the state each opens in (none: the page's default one). */
const CLIENT_PAGES: Partial<Record<number, { path: string; state?: string }>> = {
  0: { path: "/dev/ui/templates/home" },
  2: { path: "/dev/ui/templates/contacts", state: "client" },
  3: { path: "/dev/ui/templates/unanswered", state: "client" },
  4: { path: "/dev/ui/templates/knowledge", state: "client" },
  6: { path: "/dev/ui/templates/home" },
};

/** `current` is the index of the current item (0 = Inicio). */
export function clientNav(ctx: GalleryContext, current: number): Nav {
  const s = ctx.t.shell;
  const nav: NavItem[] = s.client.nav.map((label, i) => {
    const page = CLIENT_PAGES[i];
    return {
      href: page === undefined ? `#${CLIENT[i]}` : ctx.href({ state: page.state }, page.path),
      label,
      icon: CLIENT[i]!,
      current: i === current,
      count:
        i === 3
          ? { value: sample.kpis7d.unanswered, tone: "warn" as const, label: s.client.pending(sample.kpis7d.unanswered) }
          : undefined,
    };
  });
  return { nav, mobileTabs: [0, 1, 2, 3].map((i) => ({ ...nav[i]!, label: s.client.tabs[i]! })) };
}
