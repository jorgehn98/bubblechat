import type { ReactNode } from "react";

import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import { Select } from "../../controls/Select";
import { PageHeader } from "../../layout/PageHeader";
import { LinkTabs } from "../../navigation/LinkTabs";
import { Hidden } from "../Hidden";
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
  /** Above the title: the parent screen, like the other detail screens' «‹ Parent». */
  back?: { href: string; label: string };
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
export function ContentHeader({ back, title, status, subtitle, aside, bots, sections }: ContentHeaderProps) {
  const switcher =
    bots !== undefined && bots.options.length > 1 ? (
      <form action={bots.action} method="get" className={styles.switcher}>
        <Hidden values={bots.hidden} />
        <Field label={bots.label}>
          {(p) => (
            <Select {...p} key={bots.value} name={bots.name} defaultValue={bots.value} autoComplete="off">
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
      {back !== undefined && (
        <div>
          <Button variant="ink" href={back.href} icon="chevron-left">
            {back.label}
          </Button>
        </div>
      )}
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