import type { ContactDetailTexts } from "@/ui/templates/leads/ContactDetailTemplate";

import type { Lang } from "../../_copy";
import { deliveryTexts, errorTexts } from "../contacts/_copy";

const es = {
  states: {
    label: "Estados de la plantilla",
    delivered: "Admin · entregado",
    failed: "Admin · fallido",
    "no-webhook": "Admin · sin webhook",
    client: "Cliente",
    resent: "Admin · reenviado",
  },
  resentNotice: "Reenvío en cola",
  language: "Español",
  fields: { name: "Nombre", phone: "Teléfono", company: "Empresa", postcode: "Código postal", message: "Mensaje" },
  delivery: {
    delivered: { attempts: "1", lastAttempt: "ayer 18:13", revision: "1", deliveredAt: "ayer a las 18:13" },
    failed: { attempts: "6 de 6", lastAttempt: "hoy 08:14", revision: "2" },
  },
  texts: {
    back: "Contactos",
    captured: "captado {date}",
    data: { title: "Datos del contacto", meta: "Los campos del formulario", conversation: "Ver la conversación" },
    delivery: {
      title: "Envío al webhook",
      clientTitle: "Envío a tu sistema",
      deliveredAt: "Entregado a tu sistema {date}.",
      undelivered: "Todavía no ha llegado a tu sistema. Si tarda, avisa a tu administrador.",
      attempts: "Intentos",
      lastError: "Último error",
      lastAttempt: "Último intento",
      revision: "Revisión",
      none: "Este bot no tiene webhook activado: el contacto solo se guarda en el panel.",
      configure: "Configurar el webhook",
      states: deliveryTexts.es,
      errors: errorTexts.es,
      resend: { label: "Reenviar", pending: "Reenviando…" },
    },
    privacy: {
      title: "Datos personales",
      retention: "Se borrará automáticamente a partir del {date}, según la conservación del bot.",
      remove: {
        trigger: "Borrar el contacto",
        title: "¿Borrar este contacto?",
        description:
          "Se borran sus datos del panel y de las exportaciones. La conversación se conserva. Lo que ya se envió al webhook no se puede recuperar desde aquí.",
        confirm: "Borrar",
        cancel: "Cancelar",
      },
    },
    missing: "Sin dato",
  } satisfies ContactDetailTexts,
};

const en: typeof es = {
  states: {
    label: "Template states",
    delivered: "Admin · delivered",
    failed: "Admin · failed",
    "no-webhook": "Admin · no webhook",
    client: "Client",
    resent: "Admin · resent",
  },
  resentNotice: "Resend queued",
  language: "Spanish",
  fields: { name: "Name", phone: "Phone", company: "Company", postcode: "Postcode", message: "Message" },
  delivery: {
    delivered: { attempts: "1", lastAttempt: "yesterday 18:13", revision: "1", deliveredAt: "yesterday at 18:13" },
    failed: { attempts: "6 of 6", lastAttempt: "today 08:14", revision: "2" },
  },
  texts: {
    back: "Contacts",
    captured: "captured {date}",
    data: { title: "Contact details", meta: "The form's fields", conversation: "See the conversation" },
    delivery: {
      title: "Webhook delivery",
      clientTitle: "Delivery to your system",
      deliveredAt: "Delivered to your system {date}.",
      undelivered: "It has not reached your system yet. If it takes long, tell your administrator.",
      attempts: "Attempts",
      lastError: "Last error",
      lastAttempt: "Last attempt",
      revision: "Revision",
      none: "This bot has no webhook switched on: the contact is only kept in the panel.",
      configure: "Set up the webhook",
      states: deliveryTexts.en,
      errors: errorTexts.en,
      resend: { label: "Resend", pending: "Resending…" },
    },
    privacy: {
      title: "Personal data",
      retention: "It will be deleted automatically from {date} on, as the bot's retention says.",
      remove: {
        trigger: "Delete the contact",
        title: "Delete this contact?",
        description:
          "Its details are removed from the panel and from exports. The conversation stays. What was already sent to the webhook cannot be recalled from here.",
        confirm: "Delete",
        cancel: "Cancel",
      },
    },
    missing: "No data",
  },
};

export const copy: Record<Lang, typeof es> = { es, en };