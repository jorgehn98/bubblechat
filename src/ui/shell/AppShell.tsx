import Link from "next/link";
import type { ReactNode } from "react";

import { accentStyle } from "../brand/accent";
import { Lockup } from "../brand/Lockup";
import { Mark } from "../brand/Mark";
import { IconButton } from "../controls/IconButton";
import { Coat } from "../data/Coat";
import { Count } from "../feedback/Count";
import { Icon } from "../icons/Icon";
import type { FormAction } from "../templates/form-action";
import type { IconName } from "../icons/Icon";
import { Person } from "../navigation/Person";
import { UserMenu } from "../navigation/UserMenu";
import { RailSide } from "./RailSide";
import { ShellMobile } from "./ShellMobile";
import styles from "./shell.module.css";

export type NavItem = {
  href: string;
  label: string;
  icon: IconName;
  current?: boolean;
  /** Only on queues that ask for action; `label` is the full phrase for screen readers. */
  count?: { value: number; tone: "warn" | "danger" | "neutral"; label: string };
};

export type AppShellProps = {
  /** Instance branding. `accent` is validated (strict #RRGGBB) before it reaches the style. */
  brand: { name: string; logoUrl?: string; accent?: string };
  scope:
    | { kind: "instance"; title: string; meta: string }
    | { kind: "client"; title: string; meta: string; coat?: string };
  /** Visible group label above the navigation, e.g. "Administración" or the bot's name. */
  navLabel: string;
  nav: NavItem[];
  /** Phone tab bar: the first four are shown, then a "more" button that opens the full menu. Defaults to `nav`. */
  mobileTabs?: NavItem[];
  user: {
    name: string;
    role: string;
    initial?: string;
    /** When given, the person becomes a disclosure with this panel (theme, locale…). */
    menu?: ReactNode;
    /** The action is required: a sign-out button that does nothing is worse than none. */
    signOut?: { label: string; action: FormAction };
  };
  labels: { navigation: string; menu: string; quickNavigation: string; skipToContent: string; more: string };
  children: ReactNode;
};

/**
 * Panel frame: graphite sidebar and a white sheet on desktop, icon rail on
 * tablets, top bar + bottom tab bar on phones. No data, no session: all props.
 */
export function AppShell({ brand, scope, navLabel, nav, mobileTabs, user, labels, children }: AppShellProps) {
  const navigation = (
    <nav aria-label={labels.navigation}>
      <ul className={styles.nav}>
        {nav.map((item) => (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={item.current ? "page" : undefined}
              className={styles.navLink}
              data-tip=""
            >
              <Icon name={item.icon} />
              <span className={styles.navText}>{item.label}</span>
              {item.count && (
                <Count
                  value={item.count.value}
                  tone={item.count.tone}
                  label={item.count.label}
                  className={styles.navCount}
                />
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );

  // In the sidebar the block is a named group. On the tablet rail its name is a tooltip the keyboard must reach
  // too, so RailSide makes it focusable in that band only (elsewhere it would be an empty tab stop).
  const scopeBlock = (inSidebar: boolean) => (
    <div
      className={styles.scope}
      data-tip=""
      {...(inSidebar && { role: "group", "aria-label": `${scope.title}, ${scope.meta}`, "data-rail-focus": "" })}
    >
      {scope.kind === "client" ? (
        <Coat color={scope.coat} size="lg" />
      ) : (
        <span className={styles.instanceIcon}>
          <Icon name="server" />
        </span>
      )}
      <b className={styles.scopeText}>{scope.title}</b>
      <span className={styles.scopeText}>{scope.meta}</span>
    </div>
  );

  const viewer = (
    <div className={styles.viewer}>
      {user.menu === undefined ? (
        <Person name={user.name} role={user.role} initial={user.initial} />
      ) : (
        <UserMenu name={user.name} role={user.role} initial={user.initial}>
          {user.menu}
        </UserMenu>
      )}
      {user.signOut && (
        <form action={user.signOut.action}>
          <IconButton type="submit" icon="logout" iconSize="sm" label={user.signOut.label} />
        </form>
      )}
    </div>
  );

  const tabs = (mobileTabs ?? nav).slice(0, 4).map((item) => (
    <Link key={item.href} href={item.href} aria-current={item.current ? "page" : undefined} className={styles.tab}>
      <Icon name={item.icon} />
      {item.label}
      {item.count && (
        <Count value={item.count.value} tone={item.count.tone} label={item.count.label} className={styles.tabCount} />
      )}
    </Link>
  ));

  return (
    <div className={styles.app} data-bc-accent="" style={accentStyle(brand.accent)}>
      <a href="#main" className={styles.skip}>
        {labels.skipToContent}
      </a>
      <RailSide>
        <Lockup name={brand.name} logoUrl={brand.logoUrl} markSize={28} className={styles.lockup} />
        {scopeBlock(true)}
        <div>
          <p className={styles.navLabel}>{navLabel}</p>
          {navigation}
        </div>
        {viewer}
      </RailSide>
      <ShellMobile
        top={
          <>
            {brand.logoUrl ? <Lockup name={brand.name} logoUrl={brand.logoUrl} markSize={26} /> : <Mark size={26} />}
            <span className={styles.scopeMobile}>
              {scope.kind === "client" ? <Coat color={scope.coat} /> : <Icon name="server" size="sm" />}
              <b>{scope.title}</b>
            </span>
          </>
        }
        menu={
          <>
            {scopeBlock(false)}
            {navigation}
            {viewer}
          </>
        }
        tabs={tabs}
        menuLabel={labels.menu}
        tabsLabel={labels.quickNavigation}
        moreLabel={labels.more}
      >
        <main id="main" tabIndex={-1} className={styles.sheet}>
          {children}
        </main>
      </ShellMobile>
    </div>
  );
}
