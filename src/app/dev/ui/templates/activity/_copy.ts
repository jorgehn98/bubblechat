// Texts of the activity template page (es/en). A copy for the gallery, independent of the panel's dictionary
// (`activity` in platform/i18n): the gallery shows sample states, and the real page words its own.
import type { ActivityTexts } from "@/ui/templates/activity/ActivityTemplate";

import type { Lang } from "../../_copy";

export type ActivityState = "events" | "events-filtered" | "events-empty" | "events-nomatch" | "changes" | "changes-empty" | "error";

type ActivityCopy = {
  statesLabel: string;
  states: Record<ActivityState, string>;
  texts: ActivityTexts;
  subtitle: string;
  /** The "all" option of each filter select. */
  all: { client: string; core: string; actor: string; subjectType: string };
  pages: { label: string; events: string; changes: string; previous: string; next: string };
};

const es: ActivityCopy = {
  statesLabel: "Estados de la plantilla",
  states: {
    events: "Eventos",
    "events-filtered": "Eventos filtrados",
    "events-empty": "Eventos vacío",
    "events-nomatch": "Eventos sin resultados",
    changes: "Cambios",
    "changes-empty": "Cambios vacío",
    error: "Error de carga",
  },
  subtitle: "Errores y avisos de toda la instancia, y quién cambió qué",
  texts: {
    title: "Actividad",
    tabsLabel: "Registros",
    tabs: { events: "Eventos", changes: "Cambios" },
    levels: { error: "Error", warn: "Aviso", info: "Info" },
    filters: {
      label: "Filtros",
      level: "Nivel",
      allLevels: "Todos los niveles",
      client: "Cliente",
      core: "Núcleo",
      actor: "Actor",
      subjectType: "Tipo de sujeto",
      from: "Desde",
      to: "Hasta",
      apply: "Aplicar",
    },
    events: {
      title: "Eventos",
      columns: { time: "Hora", level: "Nivel", event: "Evento", client: "Cliente", subject: "Sujeto", data: "Datos" },
      empty: "Todavía no hay eventos. Aparecen aquí los errores y avisos de los bots, las herramientas y los trabajos de la instancia.",
      noResults: "Ningún evento coincide con estos filtros.",
    },
    changes: {
      title: "Cambios",
      columns: { time: "Hora", actor: "Quién", action: "Acción", subject: "Sujeto", fields: "Campos cambiados" },
      hostsAdded: "Hosts añadidos",
      hostsRemoved: "Hosts quitados",
      empty: "Todavía no hay cambios registrados. Aparecen aquí cuando alguien edita un bot, un cliente o una herramienta.",
      noResults: "Ningún cambio coincide con estos filtros.",
    },
    actor: { system: "Sistema (trabajos)", deleted: "Usuario borrado" },
    missing: "Sin dato",
    clearFilters: "Quitar los filtros",
    error: { message: "No se ha podido cargar el registro. Vuelve a intentarlo en unos segundos.", retry: "Reintentar" },
  },
  all: { client: "Todos los clientes", core: "Todos los núcleos", actor: "Todos los actores", subjectType: "Todos los tipos" },
  pages: { label: "Páginas del registro", events: "7 eventos", changes: "6 cambios", previous: "Anterior", next: "Siguiente" },
};

const en: ActivityCopy = {
  statesLabel: "Template states",
  states: {
    events: "Events",
    "events-filtered": "Events filtered",
    "events-empty": "Events empty",
    "events-nomatch": "Events no results",
    changes: "Changes",
    "changes-empty": "Changes empty",
    error: "Load error",
  },
  subtitle: "Errors and warnings of the whole instance, and who changed what",
  texts: {
    title: "Activity",
    tabsLabel: "Logs",
    tabs: { events: "Events", changes: "Changes" },
    levels: { error: "Error", warn: "Warning", info: "Info" },
    filters: {
      label: "Filters",
      level: "Level",
      allLevels: "All levels",
      client: "Client",
      core: "Core",
      actor: "Actor",
      subjectType: "Subject type",
      from: "From",
      to: "To",
      apply: "Apply",
    },
    events: {
      title: "Events",
      columns: { time: "Time", level: "Level", event: "Event", client: "Client", subject: "Subject", data: "Data" },
      empty: "No events yet. Errors and warnings of the bots, the tools and the instance's jobs show up here.",
      noResults: "No event matches these filters.",
    },
    changes: {
      title: "Changes",
      columns: { time: "Time", actor: "Who", action: "Action", subject: "Subject", fields: "Fields changed" },
      hostsAdded: "Hosts added",
      hostsRemoved: "Hosts removed",
      empty: "No changes recorded yet. They show up here when someone edits a bot, a client or a tool.",
      noResults: "No change matches these filters.",
    },
    actor: { system: "System (jobs)", deleted: "Deleted user" },
    missing: "No data",
    clearFilters: "Clear the filters",
    error: { message: "The log could not be loaded. Try again in a few seconds.", retry: "Retry" },
  },
  all: { client: "All clients", core: "All cores", actor: "All actors", subjectType: "All types" },
  pages: { label: "Log pages", events: "7 events", changes: "6 changes", previous: "Previous", next: "Next" },
};

export const copy: Record<Lang, ActivityCopy> = { es, en };
