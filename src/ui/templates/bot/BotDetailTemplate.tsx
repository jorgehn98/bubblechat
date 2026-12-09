import Link from "next/link";
import { useId } from "react";
import type { ReactNode } from "react";

import { Button } from "../../controls/Button";
import { Card } from "../../data/Card";
import { Coat } from "../../data/Coat";
import { Kpi, KpiStrip } from "../../data/KpiStrip";
import { EmptyState } from "../../feedback/EmptyState";
import { Finding } from "../../feedback/Finding";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { BlockHeader } from "../../layout/BlockHeader";
import { Col, Grid } from "../../layout/Grid";
import { PageHeader } from "../../layout/PageHeader";
import { LinkTabs } from "../../navigation/LinkTabs";
import type { BotStatus } from "../bots/BotsListTemplate";
import { ConversationList } from "../conversations/ConversationList";
import type { ConversationListTexts, ConversationRow } from "../conversations/ConversationList";
import { AgentPanel } from "./AgentPanel";
import type { AgentPanelProps } from "./AgentPanel";
import { BotInsights } from "./BotInsights";
import type { BotInsightsProps } from "./BotInsights";
import styles from "./bot.module.css";

export type BotAppearance = {
  id: string;
  name: string;
  domain: string;
  coat: string;
  /** Preformatted by the platform i18n; null while there is no data: the figure is left out. */
  conversations30d: string | null;
  /** The appearance editor. */
  href?: string;
};

/** The header shows this many coats and counts the rest: names and domains are in the Appearances card, which lists them all. */
const MAX_HEADER_COATS = 3;

export type BotKpi = {
  label: string;
  /** Preformatted by the platform i18n. */
  value: string;
  unit?: string;
  delta?: string;
  deltaTone?: "neutral" | "warn" | "danger";
};

export type BotTab = "summary" | "agent" | "settings";

export type BotDetailTexts = {
  status: Record<BotStatus, string>;
  appearancesLabel: string;
  /** After the figure, e.g. "conversaciones en 30 días". */
  in30d: string;
  tabsLabel: string;
  tabs: {
    summary: string;
    agent: string;
    /** Only shown when the page gives `settings`. */
    settings?: string;
    appearances: string;
    conversations: string;
    knowledge: string;
    contacts: string;
  };
  kpis: { title: string; meta?: string };
  /** `error` and `retry`: shown in place of the list when it could not be read. */
  recent: { title: string; meta?: string; all: string; empty: string; error: string; retry: string };
  /** `empty`: shown when the bot has no appearance yet. */
  appearances: { title: string; meta?: string; add: string; empty?: string };
  conversation: ConversationListTexts;
};

export type BotDetailTemplateProps = {
  bot: { name: string; status: BotStatus; subtitle: string };
  appearances: BotAppearance[];
  /** One per screen; its action (the screen's primary) is a slot. Shown on the summary tab. */
  finding?: { tone: "warn" | "danger" | "calm"; label: string; text: string; action?: ReactNode };
  /** The first is the figure that answers the screen. */
  kpis: BotKpi[];
  recent: ConversationRow[];
  /** The latest conversations could not be read: the card says so, with a retry link, and not "none yet". */
  recentError?: { retryHref: string };
  tab: BotTab;
  links: {
    summary: string;
    agent: string;
    settings?: string;
    appearances: string;
    conversations: string;
    /** Stage-2 content pages of this bot; each tab is shown when its link is given. */
    knowledge?: string;
    contacts?: string;
    newAppearance?: string;
  };
  /** Client users cannot touch the prompt, the model or the status: the Agente tab is not rendered at all. */
  canEditAgent: boolean;
  /** Needed when `canEditAgent`. */
  agent?: Omit<AgentPanelProps, "status">;
  /**
   * The cards of the admin's Ajustes tab, one after another (retention today, the spend cap later), given
   * by the page when that tab is the current one. The tab itself is shown to the admin when `links.settings`
   * is given; a client user's page gets neither.
   */
  settings?: ReactNode;
  /**
   * The month's analytics and metrics (stage 4), shown on the summary tab between the tabs and the cards.
   * Without it the tab is the stage-3 one. A page that gives it usually drops the 7-day `kpis`, which the
   * block's month figures replace.
   */
  insights?: BotInsightsProps;
  texts: BotDetailTexts;
};

/** A bot's page: header with its coats, finding, KPIs and the Resumen / Agente / Ajustes tabs. */
export function BotDetailTemplate({
  bot,
  appearances,
  finding,
  kpis,
  recent,
  recentError,
  tab,
  links,
  canEditAgent,
  agent,
  settings,
  insights,
  texts,
}: BotDetailTemplateProps) {
  const kpisId = useId();
  // The Agente tab is the admin's on every tab; its panel needs `agent`, which the page reads only on that tab.
  const showAgent = canEditAgent;
  const settingsLink = links.settings;
  const settingsLabel = texts.tabs.settings;
  const showSettings = canEditAgent && settingsLink !== undefined && settingsLabel !== undefined;
  const current: BotTab = tab === "agent" && showAgent && agent !== undefined ? "agent" : tab === "settings" && showSettings ? "settings" : "summary";
  const tabs = [
    { href: links.summary, label: texts.tabs.summary, current: current === "summary" },
    ...(showAgent ? [{ href: links.agent, label: texts.tabs.agent, current: current === "agent" }] : []),
    ...(showSettings ? [{ href: settingsLink, label: settingsLabel, current: current === "settings" }] : []),
    { href: links.appearances, label: texts.tabs.appearances },
    { href: links.conversations, label: texts.tabs.conversations },
    ...(links.knowledge === undefined ? [] : [{ href: links.knowledge, label: texts.tabs.knowledge }]),
    ...(links.contacts === undefined ? [] : [{ href: links.contacts, label: texts.tabs.contacts }]),
  ];

  return (
    <>
      <PageHeader
        title={bot.name}
        status={
          <StatusPill tone={bot.status === "active" ? "ok" : "neutral"}>{texts.status[bot.status]}</StatusPill>
        }
        subtitle={bot.subtitle}
        aside={
          appearances.length > 0 ? (
            <ul className={styles.coats} aria-label={texts.appearancesLabel}>
              {appearances.slice(0, MAX_HEADER_COATS).map((a) => (
                <li key={a.id} title={a.name}>
                  <Coat color={a.coat} size="lg" />
                  <span className="bc-sr-only">{a.name}</span>
                </li>
              ))}
              {appearances.length > MAX_HEADER_COATS && (
                <li className={styles.more}>
                  <span aria-hidden="true">+{appearances.length - MAX_HEADER_COATS}</span>
                  <span className="bc-sr-only">{appearances.slice(MAX_HEADER_COATS).map((a) => a.name).join(", ")}</span>
                </li>
              )}
            </ul>
          ) : undefined
        }
      />
      {current === "summary" && finding && (
        <Finding tone={finding.tone} label={finding.label} action={finding.action}>
          {finding.text}
        </Finding>
      )}
      {current === "summary" && kpis.length > 0 && (
        <section aria-labelledby={kpisId}>
          <BlockHeader id={kpisId} title={texts.kpis.title} meta={texts.kpis.meta} />
          <KpiStrip cols={kpis.length}>
            {kpis.map((k, i) => (
              <Kpi
                key={k.label}
                label={k.label}
                value={k.value}
                unit={k.unit}
                main={i === 0}
                delta={k.delta}
                deltaTone={k.deltaTone}
              />
            ))}
          </KpiStrip>
        </section>
      )}
      <LinkTabs label={texts.tabsLabel} tabs={tabs} />
      {current === "summary" && insights && <BotInsights {...insights} />}
      {current === "agent" && agent ? (
        <AgentPanel {...agent} status={bot.status} />
      ) : current === "settings" ? (
        <Grid>
          <Col>{settings}</Col>
        </Grid>
      ) : (
        <Grid>
          <Col>
            <Card
              title={texts.recent.title}
              aside={texts.recent.meta}
              flush
              footer={
                recent.length > 0 && !recentError ? (
                  <Button variant="ink" href={links.conversations} iconEnd="arrow">
                    {texts.recent.all}
                  </Button>
                ) : undefined
              }
            >
              {recentError ? (
                <div className={styles.pad}>
                  <InlineAlert
                    action={
                      <Button size="sm" href={recentError.retryHref} icon="refresh">
                        {texts.recent.retry}
                      </Button>
                    }
                  >
                    {texts.recent.error}
                  </InlineAlert>
                </div>
              ) : recent.length > 0 ? (
                <ConversationList rows={recent} texts={texts.conversation} />
              ) : (
                <EmptyState>{texts.recent.empty}</EmptyState>
              )}
            </Card>
          </Col>
          <Col>
            <Card
              id="appearances"
              title={texts.appearances.title}
              aside={texts.appearances.meta}
              flush
              footer={
                links.newAppearance !== undefined ? (
                  <Button variant="ink" href={links.newAppearance} icon="plus">
                    {texts.appearances.add}
                  </Button>
                ) : undefined
              }
            >
              {appearances.length === 0 && texts.appearances.empty !== undefined && (
                <EmptyState>{texts.appearances.empty}</EmptyState>
              )}
              <ul className={styles.appearances}>
                {appearances.map((a) => (
                  <li key={a.id}>
                    <Coat color={a.coat} size="lg" />
                    <span className={styles.appearance}>
                      {a.href ? (
                        <Link href={a.href} className={styles.link}>
                          {a.name}
                        </Link>
                      ) : (
                        <b>{a.name}</b>
                      )}
                      <span className={styles.dom}>{a.domain}</span>
                      {a.conversations30d !== null && (
                        <span className={styles.n}>
                          {a.conversations30d} {texts.in30d}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          </Col>
        </Grid>
      )}
    </>
  );
}
