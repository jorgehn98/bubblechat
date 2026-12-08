import type { ReactNode } from "react";

import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import { Select } from "../../controls/Select";
import { PageHeader } from "../../layout/PageHeader";
import { LinkTabs } from "../../navigation/LinkTabs";
import styles from "./content.module.css";

/** Picks the bot when a client has several: a GET form, so it works without script. */
export type BotSwitcher = {
  label: string;
  /** Query parameter name, e.g. "bot". */
  name: string;
  options: Array<{ value: string; label: string }>;
  value: string;
  /** The page URL the form navigates to. */
  action: string;
  submitLabel: string;
  /** Other query parameters to keep (e.g. the section). */
  hidden?: Record<string, string>;
};

export type ContentHeaderProps = {
  /** The object's name (the bot, or "Contactos"), never a greeting. */
  title: ReactNode;
  status?: ReactNode;
  subtitle?: ReactNode;
  /** Right side when there is no bot switcher: usually the secondary action. */
  aside?: ReactNode;
  /** Only rendered with two or more options. */
  bots?: BotSwitcher;
  /** Route tabs below the header, e.g. Documentos / Catálogo. */
  sections?: { label: string; items: Array<{ href: string; label: string; current?: boolean }> };
};

/** Header of the content pages (knowledge, catalogue, contacts): title, bot switcher and section tabs. */
export function ContentHeader({ title, status, subtitle, aside, bots, sections }: ContentHeaderProps) {
  const switcher =
    bots !== undefined && bots.options.length > 1 ? (
      <form action={bots.action} method="get" className={styles.switcher}>
        {Object.entries(bots.hidden ?? {}).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <Field label={bots.label}>
          {(p) => (
            <Select {...p} name={bots.name} defaultValue={bots.value}>
              {bots.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Button type="submit" size="sm">
          {bots.submitLabel}
        </Button>
      </form>
    ) : undefined;

  return (
    <>
      <PageHeader
        title={title}
        status={status}
        subtitle={subtitle}
        aside={switcher ?? aside}
      />
      {sections !== undefined && <LinkTabs label={sections.label} tabs={sections.items} />}
    </>
  );
}