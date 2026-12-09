import type { ReactNode } from "react";

import { InlineAlert } from "../../feedback/InlineAlert";
import { PageHeader } from "../../layout/PageHeader";
import { LinkTabs } from "../../navigation/LinkTabs";
import styles from "./settings.module.css";

export type SettingsSection = "billing" | "railway" | "analytics" | "mcp";

/** One value per tab; the MCP one is optional: without it that tab is not shown. */
export type SettingsTabs = Record<Exclude<SettingsSection, "mcp">, string> & { mcp?: string };

export type SettingsFrameTexts = {
  title: string;
  subtitle: string;
  tabsLabel: string;
  tabs: SettingsTabs;
};

type SettingsFrameProps = {
  texts: SettingsFrameTexts;
  current: SettingsSection;
  /** Route of each tab. */
  hrefs: SettingsTabs;
  /** Result of the last action. */
  notice?: { tone: "success" | "danger"; text: string };
  children: ReactNode;
};

/** The header and tabs every page of Ajustes shares. */
export function SettingsFrame({ texts, current, hrefs, notice, children }: SettingsFrameProps) {
  return (
    <>
      <PageHeader title={texts.title} subtitle={texts.subtitle} />
      {notice && (
        // InlineAlert's role prop, not a DOM element that could be an <output>.
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        <InlineAlert tone={notice.tone} role={notice.tone === "danger" ? "alert" : "status"}>
          {notice.text}
        </InlineAlert>
      )}
      <LinkTabs
        label={texts.tabsLabel}
        tabs={(["billing", "railway", "analytics", "mcp"] as const).flatMap((section) => {
          const href = hrefs[section];
          const label = texts.tabs[section];
          return href === undefined || label === undefined ? [] : [{ href, label, current: section === current }];
        })}
      />
      <div className={styles.stack}>{children}</div>
    </>
  );
}
