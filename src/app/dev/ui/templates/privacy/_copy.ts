// Gallery-only texts of the privacy page: the state names and the sample values the real screen
// gets from the search and the report. The template's own texts are the product's dictionary
// (`dictionary(lang).privacy`), which the gallery uses as it is.
import type { Lang } from "../../_copy";

export type PrivacyState = "empty" | "email" | "phone" | "truncated" | "invalid" | "report";

export const copy: Record<
  Lang,
  { statesLabel: string; states: Record<PrivacyState, string>; report: { delivered: string; possible: string; external: string } }
> = {
  es: {
    statesLabel: "Estados de la plantilla",
    states: {
      empty: "Vacía",
      email: "Resultados por email",
      phone: "Resultados por teléfono",
      truncated: "Resultados cortados",
      invalid: "Valor no válido",
      report: "Informe del borrado",
    },
    // The report's dates and lists are formatted by the screen in the panel's language.
    report: {
      delivered: "8 dic 2026, 10:51 UTC y 7 dic 2026, 18:12 UTC",
      possible: "7 dic 2026, 18:40 UTC",
      external: "stock (2) y crm (1)",
    },
  },
  en: {
    statesLabel: "Template states",
    states: {
      empty: "Empty",
      email: "Results by email",
      phone: "Results by phone",
      truncated: "Results cut",
      invalid: "Invalid value",
      report: "Erasure report",
    },
    report: {
      delivered: "Dec 8, 2026, 10:51 AM UTC and Dec 7, 2026, 6:12 PM UTC",
      possible: "Dec 7, 2026, 6:40 PM UTC",
      external: "stock (2) and crm (1)",
    },
  },
};
