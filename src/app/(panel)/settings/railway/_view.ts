import type { ClientSourceView, ConnectionView, PriceView, ProjectView } from "@/cores/infra";
import { MEASUREMENTS } from "@/cores/infra";
import type { Locale, Messages } from "@/platform/i18n";
import type { RailwaySettingsTemplateProps } from "@/ui/templates/settings/RailwaySettingsTemplate";
import { fill } from "@/ui/templates/fill";

import { ago, mediumDate, monthStart, own, utcDay } from "../../_billing/format";
import { railwayErrorText } from "../../_billing/railway-errors";

/** The day the seeded prices start on: "since the start", not a date from 1970. */
const SEEDED_FROM = "1970-01-01";

/** What the Railway screen shows. Nothing here can carry the token: no read of `infra` returns it. */
export function railwayView({
  locale,
  m,
  connection,
  projects,
  sources,
  prices,
  clientNames,
  now,
}: {
  locale: Locale;
  m: Messages;
  connection: ConnectionView;
  projects: ProjectView[];
  sources: ClientSourceView[];
  prices: PriceView[];
  clientNames: ReadonlyMap<string, string>;
  now: Date;
}): Pick<RailwaySettingsTemplateProps, "connection" | "projects" | "prices"> {
  const t = m.railwaySettings;
  const measurement = (id: string) => own<{ name: string; unit: string }>(t.measurements, id) ?? { name: id, unit: "" };
  const refreshed = projects.reduce<Date | null>((latest, project) => (latest === null || project.refreshedAt > latest ? project.refreshedAt : latest), null);
  // Fixed decimals so the column lines up; a price of a vCPU-minute starts at the fourth.
  const price = new Intl.NumberFormat(locale, { minimumFractionDigits: 9, maximumFractionDigits: 12 });

  return {
    connection: {
      status: !connection.connected ? "disconnected" : connection.status === "failed" ? "failed" : "connected",
      workspaceId: connection.workspaceId,
      lastSync: connection.at === null ? null : ago(locale, connection.at, now),
      error:
        connection.connected && connection.status === "failed" && connection.errorCode !== null
          ? { text: railwayErrorText(m, connection.errorCode), code: connection.errorCode }
          : null,
    },
    projects: {
      refreshed: refreshed === null ? null : ago(locale, refreshed, now),
      rows: projects.map((project) => ({
        id: project.projectId,
        name: project.name,
        services: project.services.map((service) => (service.deleted ? fill(t.deletedService, { name: service.name }) : service.name)),
        clients: sources
          .filter((source) => source.links.some((link) => link.projectId === project.projectId))
          .map((source) => clientNames.get(source.clientId) ?? source.clientId),
        deleted: project.deleted,
      })),
    },
    prices: {
      rows: prices.map((row) => ({
        id: `${row.measurement}:${row.effectiveFrom}`,
        measurement: measurement(row.measurement).name,
        unit: measurement(row.measurement).unit,
        price: price.format(row.usdPerUnit as `${number}`),
        from: row.effectiveFrom === SEEDED_FROM ? t.fromStart : mediumDate(locale, row.effectiveFrom),
      })),
      measurements: MEASUREMENTS.map((value) => ({ value, label: `${measurement(value).name} (${measurement(value).unit})` })),
      effectiveFrom: mediumDate(locale, monthStart(utcDay(now))),
    },
  };
}
