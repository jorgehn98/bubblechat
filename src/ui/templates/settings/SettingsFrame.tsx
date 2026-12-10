import type { ReactNode } from "react";

import { StatusSlot } from "../../feedback/StatusSlot";
import { PageHeader } from "../../layout/PageHeader";
import { LinkTabs } from "../../navigation/LinkTabs";
import styles from "./settings.module.css";

export type SettingsSection = "general" | "billing" | "railway" | "analytics" | "mcp";

/** Route of each tab; the MCP one only once its page exists. */
export type SettingsHrefs = Record<Exclude<SettingsSection, "mcp">, string> & { mcp?: string };

export type SettingsFrameTexts = {
  title: string;
  subtitle: string;
  tabsLabel: string;
  /** A tab is shown only with its route and its name. */
  tabs: Record<Exclude<SettingsSection, "mcp">, string> & { mcp?: string };
};

type SettingsFrameProps = {
  texts: SettingsFrameTexts;
  current: SettingsSection;
  hrefs: SettingsHrefs;
  /** Result of the last action. */
  notice?: { tone: "success" | "danger"; text: string };
  children: ReactNode;
};

/** The header and tabs every page of Ajustes shares. */
export function SettingsFrame({ texts, current, hrefs, notice, children }: SettingsFrameProps) {
  return (
    <>
      <PageHeader title={texts.title} subtitle={texts.subtitle} />
      <StatusSlot tone={notice?.tone}>{notice?.text}</StatusSlot>
      <LinkTabs
        label={texts.tabsLabel}
        tabs={(["general", "billing", "railway", "analytics", "mcp"] as const).flatMap((section) => {
          const href = hrefs[section];
          const label = texts.tabs[section];
          return href === undefined || label === undefined ? [] : [{ href, label, current: section === current }];
        })}
      />
      <div className={styles.stack}>{children}</div>
    </>
  );
}
