import type { DeliveryTexts, ErrorCodeTexts } from "@/ui/templates/leads/delivery";
import type { ContactsListTexts } from "@/ui/templates/leads/ContactsListTemplate";

import type { Lang } from "../../_copy";

/** Shared with the contact and lead-form pages. */
export const deliveryTexts: Record<Lang, DeliveryTexts> = {
  es: {
    admin: { none: "Sin webhook", pending: "Pendiente", delivered: "Entregado", failed: "Fallido" },
    client: { delivered: "Entregado", undelivered: "Sin entregar" },
  },
  en: {
    admin: { none: "No webhook", pending: "Pending", delivered: "Delivered", failed: "Failed" },
    client: { delivered: "Delivered", undelivered: "Not delivered" },
  },
};

/** Shared with the contact and lead-form pages. */
export const errorTexts: Record<Lang, ErrorCodeTexts> = {
  es: {
    blocked_address: "La URL apunta a una dirección privada o interna que la instancia no permite.",
    dns_failed: "El nombre del servidor no se pudo resolver.",
    timeout: "El servidor no respondió a tiempo.",
    redirect_refused: "El servidor respondió con una redirección, y no se siguen.",
    network: "No se pudo conectar con el servidor.",
    invalid_url: "La URL no es válida o es demasiado larga.",
    invalid_request: "El envío no se pudo preparar: revisa la URL y las cabeceras.",
    secret_unreadable: "Un secreto guardado no se puede leer (¿ha cambiado la clave de cifrado?). Vuelve a escribirlo.",
    webhook_disabled: "El webhook estaba desactivado o borrado cuando tocaba enviar.",
    enqueue_failed: "El envío no se pudo poner en cola.",
    internal_error: "Fallo interno de la aplicación, no del webhook.",
    stuck: "El envío se interrumpió en su último intento. Vuelve a enviarlo.",
    no_webhook: "No hay ninguna URL de webhook guardada.",
    http: "El servidor respondió con el código {status}.",
    other: "Error {code}.",
  },
  en: {
    blocked_address: "The URL points to a private or internal address the instance does not allow.",
    dns_failed: "The server name could not be resolved.",
    timeout: "The server did not answer in time.",
    redirect_refused: "The server answered with a redirect, and redirects are not followed.",
    network: "The server could not be reached.",
    invalid_url: "The URL is not valid or is too long.",
    invalid_request: "The delivery could not be prepared: check the URL and the headers.",
    secret_unreadable: "A saved secret cannot be read (did the encryption key change?). Type it again.",
    webhook_disabled: "The webhook was off or cleared when the delivery was due.",
    enqueue_failed: "The delivery could not be queued.",
    internal_error: "An internal failure of the app, not the webhook's.",
    stuck: "The delivery was interrupted during its last attempt. Send it again.",
    no_webhook: "No webhook URL is saved.",
    http: "The server answered with status {status}.",
    other: "Error {code}.",
  },
};

const es = {
  states: {
    label: "Estados de la plantilla",
    admin: "Admin · un bot",
    client: "Cliente · sus bots",
    empty: "Vacía",
    "no-results": "Sin resultados",
    loading: "Cargando",
  },
  texts: {
    title: "Contactos",
    subtitle: "Datos que los visitantes dejaron en el chat · últimos 30 días",
    back: "Faro",
    export: "Exportar CSV",
    listTitle: "Contactos",
    filters: {
      label: "Filtros",
      bot: "Bot",
      appearance: "Apariencia",
      from: "Desde",
      to: "Hasta",
      delivery: "Envío",
      apply: "Aplicar",
      daysHelp: "Los días cuentan en UTC.",
      deliveryOptions: {
        admin: { all: "Todos", none: "Sin webhook", pending: "Pendiente", delivered: "Entregado", failed: "Fallido" },
        client: { all: "Todos", delivered: "Entregado", undelivered: "Sin entregar" },
      },
    },
    columns: { date: "Fecha", bot: "Bot", appearance: "Apariencia", email: "Email", delivery: "Envío" },
    delivery: deliveryTexts.es,
    missing: "Sin dato",
    empty:
      "Todavía no hay contactos. Aparecen aquí cuando un visitante deja sus datos en el chat, después de ver el aviso de privacidad.",
    noResults: "Ningún contacto coincide con estos filtros.",
    clearFilters: "Quitar los filtros",
  } satisfies ContactsListTexts,
  subtitle: {
    admin: "Faro · datos que los visitantes dejaron en el chat",
    client: "Datos que los visitantes dejaron en el chat de tus bots",
  },
  listMeta: { admin: "4 de 27", client: "6 de 31" },
  columns: { name: "Nombre", phone: "Teléfono" },
  allBots: "Todos los bots",
  allAppearances: "Todas las apariencias",
  emptyAction: "Configurar el formulario",
  pages: "Páginas de contactos",
  page: "Página 1 de 7",
  previous: "Anterior",
  next: "Siguiente",
};

const en: typeof es = {
  states: {
    label: "Template states",
    admin: "Admin · one bot",
    client: "Client · their bots",
    empty: "Empty",
    "no-results": "No results",
    loading: "Loading",
  },
  texts: {
    title: "Contacts",
    subtitle: "Details visitors left in the chat · last 30 days",
    back: "Faro",
    export: "Export CSV",
    listTitle: "Contacts",
    filters: {
      label: "Filters",
      bot: "Bot",
      appearance: "Appearance",
      from: "From",
      to: "To",
      delivery: "Delivery",
      apply: "Apply",
      daysHelp: "Days count in UTC.",
      deliveryOptions: {
        admin: { all: "All", none: "No webhook", pending: "Pending", delivered: "Delivered", failed: "Failed" },
        client: { all: "All", delivered: "Delivered", undelivered: "Not delivered" },
      },
    },
    columns: { date: "Date", bot: "Bot", appearance: "Appearance", email: "Email", delivery: "Delivery" },
    delivery: deliveryTexts.en,
    missing: "No data",
    empty:
      "No contacts yet. They show up here when a visitor leaves their details in the chat, after seeing the privacy notice.",
    noResults: "No contact matches these filters.",
    clearFilters: "Clear the filters",
  },
  subtitle: {
    admin: "Faro · details visitors left in the chat",
    client: "Details visitors left in your bots' chat",
  },
  listMeta: { admin: "4 of 27", client: "6 of 31" },
  columns: { name: "Name", phone: "Phone" },
  allBots: "All bots",
  allAppearances: "All appearances",
  emptyAction: "Set up the form",
  pages: "Contact pages",
  page: "Page 1 of 7",
  previous: "Previous",
  next: "Next",
};

export const copy: Record<Lang, typeof es> = { es, en };