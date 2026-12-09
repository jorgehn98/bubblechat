import type { ReactNode } from "react";

import { InlineAlert } from "../../feedback/InlineAlert";
import { PageHeader } from "../../layout/PageHeader";
import { LinkTabs } from "../../navigation/LinkTabs";
import styles from "./settings.module.css";

export type SettingsSection = "general" | "billing" | "railway" | "analytics";

/** Route of each tab; the analytics one only once its page exists. */
export type SettingsHrefs = Record<Exclude<SettingsSection, "analytics">, string> & { analytics?: string };

export type SettingsFrameTexts = {
  title: string;
  subtitle: string;
  tabsLabel: string;
  tabs: Record<SettingsSection, string>;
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
      {notice && (
        // InlineAlert's role prop, not a DOM element that could be an <output>.
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        <InlineAlert tone={notice.tone} role={notice.tone === "danger" ? "alert" : "status"}>
          {notice.text}
        </InlineAlert>
      )}
      <LinkTabs
        label={texts.tabsLabel}
        tabs={(["general", "billing", "railway", "analytics"] as const).flatMap((section) => {
          const href = hrefs[section];
          return href === undefined ? [] : [{ href, label: texts.tabs[section], current: section === current }];
        })}
      />
      <div className={styles.stack}>{children}</div>
    </>
  );
}
