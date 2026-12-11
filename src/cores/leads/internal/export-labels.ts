import type { Locale } from "@/platform/i18n";

import type { DeliveryState } from "../schema";

/** The fixed columns of the CSV export and the delivery states, in the panel locale. */
export const exportLabels: Record<
  Locale,
  {
    date: string;
    bot: string;
    conversation: string;
    delivery: string;
    states: Record<DeliveryState, string>;
    undelivered: string;
    /** The column that marks a contact of a test conversation (LED-D22), and its value; empty for any other. */
    test: string;
    isTest: string;
  }
> = {
  es: {
    date: "Fecha",
    bot: "Bot",
    conversation: "Conversación",
    delivery: "Envío",
    states: { none: "Sin webhook", pending: "Pendiente", delivered: "Entregado", failed: "Fallido" },
    undelivered: "Sin entregar",
    test: "Prueba",
    isTest: "Sí",
  },
  en: {
    date: "Date",
    bot: "Bot",
    conversation: "Conversation",
    delivery: "Delivery",
    states: { none: "No webhook", pending: "Pending", delivered: "Delivered", failed: "Failed" },
    undelivered: "Not delivered",
    test: "Test",
    isTest: "Yes",
  },
};
