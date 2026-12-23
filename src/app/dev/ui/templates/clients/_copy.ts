// Texts of the clients template page (es/en). Gallery only.
import type { ClientFormTexts } from "@/ui/templates/clients/ClientFormTemplate";
import type { ClientsListTexts } from "@/ui/templates/clients/ClientsListTemplate";

import type { Lang } from "../../_copy";

export type ClientsState =
  | "billing"
  | "billing-errors"
  | "billing-uncapped"
  | "billing-loading"
  | "billing-empty"
  | "billing-error"
  | "billing-no-rate"
  | "billing-railway"
  | "billing-unreconciled"
  | "billing-marks"
  | "default"
  | "errors" | "archived" | "all" | "empty" | "no-results" | "loading" | "new" | "new-error";

type ClientsCopy = {
  statesLabel: string;
  states: Record<ClientsState, string>;
  /** noResults depends on the query: the page builds it. */
  list: Omit<ClientsListTexts, "noResults">;
  form: ClientFormTexts;
  subtitle: string;
  emptySubtitle: string;
  meta: (n: number) => string;
  statusTabs: { active: string; archived: string; all: string };
  noResults: (query: string, tab: string) => string;
  pages: { label: string; status: string; previous: string; next: string };
  finding: { label: string; text: string; action: string };
  /** The admin home's errors finding (`ErrorsFinding`), shown instead of the other one: one per screen. */
  errorsFinding: { count: number; label: string; text: string; action: string };
  coatError: string;
};

const es: ClientsCopy = {
  statesLabel: "Estados de la plantilla",
  states: {
    billing: "Con importes",
    "billing-errors": "Importes · errores",
    "billing-uncapped": "Importes · bots sin tope",
    "billing-loading": "Importes · cargando",
    "billing-empty": "Importes · vacía",
    "billing-error": "Importes · error en el bloque",
    "billing-no-rate": "Importes · sin tipo de cambio",
    "billing-railway": "Importes · Railway desconectado",
    "billing-unreconciled": "Importes · días sin cuadrar",
    "billing-marks": "Importes · marcas por fila",
    default: "Lista sin importes",
    errors: "Con errores",
    archived: "Archivados",
    all: "Todos",
    empty: "Vacía",
    "no-results": "Sin resultados",
    loading: "Cargando",
    new: "Nuevo cliente",
    "new-error": "Nuevo con error",
  },
  list: {
    title: "Clientes",
    newClient: "Nuevo cliente",
    tableTitle: "Lista de clientes",
    columns: {
      client: "Cliente",
      status: "Estado",
      bots: "Bots",
      users: "Usuarios",
      conversations30d: "Conversaciones 30 días",
      created: "Alta",
    },
    status: { active: "Activo", archived: "Archivado" },
    filtersLabel: "Filtrar por estado",
    searchLabel: "Buscar clientes por nombre",
    searchPlaceholder: "Nombre del cliente",
    search: "Buscar",
    missing: "Sin dato",
    empty: "Todavía no hay clientes. Crea el primero para darle sus usuarios y su bot.",
    emptyAction: "Crear el primer cliente",
    clearFilters: "Quitar la búsqueda",
  },
  form: {
    title: "Nuevo cliente",
    subtitle: "Su nombre y el color de su marca. Los usuarios y los bots se añaden después.",
    formTitle: "Datos del cliente",
    name: "Nombre",
    namePlaceholder: "Por ejemplo, Ciclos Alameda",
    coat: "Color de la marca",
    coatHelp: "En formato #RRGGBB. Solo se ve en su muestra, nunca de fondo ni en un botón.",
    coatPlaceholder: "#RRGGBB",
    submit: "Crear cliente",
    submitting: "Creando…",
    cancel: "Cancelar",
    afterTitle: "Después de crearlo",
    after: [
      "Añade sus usuarios: cada uno entra con una contraseña temporal y la cambia al entrar.",
      "Crea su bot desde Bots y asígnaselo.",
      "Puedes renombrarlo o archivarlo cuando quieras. Archivado, nadie de ese cliente puede entrar y sus bots no responden en las webs.",
    ],
  },
  subtitle: "4 clientes activos y 1 archivado · 7 bots",
  emptySubtitle: "Sin clientes todavía",
  meta: (n) => (n === 1 ? "1 cliente" : `${n} clientes`),
  statusTabs: { active: "Activos", archived: "Archivados", all: "Todos" },
  noResults: (query, tab) => `Ningún cliente coincide con «${query}» en ${tab}.`,
  pages: { label: "Páginas de clientes", status: "Página 1 de 1", previous: "Anterior", next: "Siguiente" },
  finding: {
    label: "Lo que pide atención",
    text: "Talleres Orbe (muestra) tiene 2 usuarios que no han cambiado su contraseña temporal desde hace 9 días.",
    action: "Ver Talleres Orbe",
  },
  errorsFinding: { count: 7, label: "Lo que falla hoy", text: "7 errores en las últimas 24 h", action: "Ver en Actividad" },
  coatError: "Faltan cifras: usa seis después de la almohadilla, como #6b21a8.",
};

const en: ClientsCopy = {
  statesLabel: "Template states",
  states: {
    billing: "With amounts",
    "billing-errors": "Amounts · errors",
    "billing-uncapped": "Amounts · bots without cap",
    "billing-loading": "Amounts · loading",
    "billing-empty": "Amounts · empty",
    "billing-error": "Amounts · block error",
    "billing-no-rate": "Amounts · no exchange rate",
    "billing-railway": "Amounts · Railway disconnected",
    "billing-unreconciled": "Amounts · unreconciled days",
    "billing-marks": "Amounts · row marks",
    default: "List without amounts",
    errors: "With errors",
    archived: "Archived",
    all: "All",
    empty: "Empty",
    "no-results": "No results",
    loading: "Loading",
    new: "New client",
    "new-error": "New with error",
  },
  list: {
    title: "Clients",
    newClient: "New client",
    tableTitle: "Client list",
    columns: {
      client: "Client",
      status: "Status",
      bots: "Bots",
      users: "Users",
      conversations30d: "Conversations 30 days",
      created: "Created",
    },
    status: { active: "Active", archived: "Archived" },
    filtersLabel: "Filter by status",
    searchLabel: "Search clients by name",
    searchPlaceholder: "Client name",
    search: "Search",
    missing: "No data",
    empty: "There are no clients yet. Create the first one to give it its users and its bot.",
    emptyAction: "Create the first client",
    clearFilters: "Clear the search",
  },
  form: {
    title: "New client",
    subtitle: "Its name and its brand colour. Users and bots are added afterwards.",
    formTitle: "Client details",
    name: "Name",
    namePlaceholder: "For example, Ciclos Alameda",
    coat: "Brand colour",
    coatHelp: "As #RRGGBB. It only shows in its swatch, never as a background or a button.",
    coatPlaceholder: "#RRGGBB",
    submit: "Create client",
    submitting: "Creating…",
    cancel: "Cancel",
    afterTitle: "After creating it",
    after: [
      "Add its users: each one signs in with a temporary password and changes it on the way in.",
      "Create its bot from Bots and assign it.",
      "You can rename or archive it at any time. Once archived, nobody from that client can sign in and its bots do not answer on their websites.",
    ],
  },
  subtitle: "4 active clients and 1 archived · 7 bots",
  emptySubtitle: "No clients yet",
  meta: (n) => (n === 1 ? "1 client" : `${n} clients`),
  statusTabs: { active: "Active", archived: "Archived", all: "All" },
  noResults: (query, tab) => `No client matches “${query}” in ${tab}.`,
  pages: { label: "Client pages", status: "Page 1 of 1", previous: "Previous", next: "Next" },
  finding: {
    label: "What needs attention",
    text: "Talleres Orbe (muestra) has 2 users who have not changed their temporary password for 9 days.",
    action: "See Talleres Orbe",
  },
  errorsFinding: { count: 7, label: "What fails today", text: "7 errors in the last 24 h", action: "See in Activity" },
  coatError: "Digits are missing: use six after the hash, like #6b21a8.",
};

export const copy: Record<Lang, ClientsCopy> = { es, en };
