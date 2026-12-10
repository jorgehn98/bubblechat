import type { ReactNode } from "react";

import { getBrand, getLocale, localeOptions } from "@/app/_chrome/chrome";
import { getClient } from "@/cores/clients";
import { dictionary } from "@/platform/i18n";
import { Button } from "@/ui/controls/Button";
import { LocaleSelect } from "@/ui/locale/LocaleSelect";
import { AppShell, type AppShellProps, type NavItem } from "@/ui/shell/AppShell";
import { ThemeSelect } from "@/ui/theme/ThemeSelect";

import type { Signed } from "../_auth/access";
import { signOutAction } from "../_auth/actions";

export type Section = "clients" | "bots" | "conversations" | "unanswered" | "knowledge" | "contacts" | "activity" | "privacy" | "settings" | "home" | "account";

/**
 * The AppShell of a panel page. Each page renders it with its own `section` and `path`
 * (a layout cannot know the current route), after requireScope.
 */
export async function PanelShell({
  signed,
  section,
  path,
  children,
}: {
  signed: Signed;
  section: Section;
  /** This page with its query, where the language switch comes back to. */
  path: string;
  children: ReactNode;
}) {
  const [locale, brand] = await Promise.all([getLocale(), getBrand()]);
  const m = dictionary(locale);
  const s = m.shell;
  const item = (href: string, label: string, icon: NavItem["icon"], of: Section): NavItem => ({
    href,
    label,
    icon,
    current: section === of,
  });

  let scope: AppShellProps["scope"];
  let nav: NavItem[];
  let mobileTabs: NavItem[] | undefined;
  let navLabel: string;
  let role: string;
  if (signed.scope.kind === "admin") {
    scope = { kind: "instance", title: s.admin.scopeTitle, meta: s.admin.scopeMeta };
    nav = [
      item("/clients", s.admin.nav.clients, "users", "clients"),
      item("/bots", s.admin.nav.bots, "bot", "bots"),
      item("/conversations", s.admin.nav.conversations, "chat", "conversations"),
      item("/privacy", s.admin.nav.privacy, "shield", "privacy"),
      item("/activity", s.admin.nav.activity, "receipt", "activity"),
      item("/settings", s.admin.nav.settings, "gear", "settings"),
    ];
    // The bar's first four, with the same short name for conversations as the client's: the long one does not fit a fifth of a phone.
    mobileTabs = [nav[0]!, nav[1]!, { ...nav[2]!, label: s.client.tabConversations }, nav[3]!];
    navLabel = s.admin.navLabel;
    role = s.admin.role;
  } else {
    // getScope only grants a client scope while its client is active, so it exists.
    const client = await getClient(signed.scope, signed.scope.clientId);
    scope = { kind: "client", title: client?.name ?? "", meta: s.client.scopeMeta };
    nav = [
      item("/", s.client.nav.home, "home", "home"),
      item("/bots", s.client.nav.bots, "bot", "bots"),
      item("/conversations", s.client.nav.conversations, "chat", "conversations"),
      item("/unanswered", s.client.nav.unanswered, "question", "unanswered"),
      item("/knowledge", s.client.nav.knowledge, "book", "knowledge"),
      item("/contacts", s.client.nav.contacts, "contact", "contacts"),
      item("/account", s.client.nav.account, "users", "account"),
    ];
    // DESIGN.md §13: home, chats, contacts and unanswered are in the bar; the rest is under "More". Without the
    // unanswered counter, which would take a read on every page.
    mobileTabs = [nav[0]!, { ...nav[2]!, label: s.client.tabConversations }, nav[5]!, { ...nav[3]!, label: s.client.tabUnanswered }];
    navLabel = s.client.navLabel;
    role = s.client.role;
  }

  return (
    <AppShell
      brand={brand}
      scope={scope}
      navLabel={navLabel}
      nav={nav}
      mobileTabs={mobileTabs}
      labels={s.labels}
      user={{
        name: signed.account.name,
        role,
        menu: (
          <>
            <ThemeSelect legend={m.common.theme} labels={m.common.themes} showLegend />
            <LocaleSelect label={m.common.language} value={locale} options={localeOptions(locale, path)} />
            <Button variant="ink" icon="lock" href="/change-password">
              {s.menu.password}
            </Button>
            {/* AGPL-3.0 §13: every user of the service can reach its source. */}
            <Button variant="ink" icon="globe" href="/source">
              {s.menu.source}
            </Button>
          </>
        ),
        signOut: { label: s.signOut, action: signOutAction },
      }}
    >
      {children}
    </AppShell>
  );
}