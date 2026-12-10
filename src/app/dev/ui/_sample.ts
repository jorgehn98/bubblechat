// Anonymised sample data for the gallery. Fictional names only: never the
// reference client's. Amounts follow ADR 0013:
// total = fee + (infra + AI × 1.055) × (1 + margin).

export const sample = {
  instance: "BubbleChat",
  whiteLabel: "Agencia Norte (muestra)",
  // A sample white-label logo served by the gallery (same-origin, as Lockup requires).
  whiteLabelLogo: "/dev/ui/sample-logo.svg",
  client: { name: "Ciclos Alameda", coat: "#6b21a8", legal: "Ciclos Alameda S.L. (muestra)" },
  bot: "Faro",
  viewer: "Marta (muestra)",
  admin: "Admin",
  appearances: [
    { name: "Ciclos Alameda", domain: "ciclosalameda.example", coat: "#6b21a8", conversations30d: 41 },
    { name: "Pedalea", domain: "pedalea.example", coat: "#15803D", conversations30d: 9 },
    { name: "Rutas Alameda", domain: "rutasalameda.example", coat: "#0e7490", conversations30d: 3 },
  ],
  productRefs: ["CASC-URB-M", "EBIKE-KIT-250"],
  clients: [
    { id: "alameda", name: "Ciclos Alameda", coat: "#6b21a8", bots: ["Faro"], conversations: 16, toDate: 104.37, projected: 115.9, errors: 0 },
    { id: "ribera", name: "Panadería Ribera (muestra)", coat: "#b45309", bots: ["Mostrador", "Encargos"], conversations: 38, toDate: 61.06, projected: 63.7, errors: 3 },
    { id: "sol", name: "Clínica Dental Sol (muestra)", coat: "#0f766e", bots: ["Recepción"], conversations: 22, toDate: 87.14, projected: 106.4, errors: 0 },
    { id: "orbe", name: "Talleres Orbe (muestra)", coat: "#4338ca", bots: ["Citas", "Recambios", "Flotas"], conversations: 7, toDate: 127.16, projected: 147.1, errors: 0 },
  ],
  totals: { bots: 7, conversations: 83, toDate: 379.73, projected: 433.1, fees: 360, cost: 16.63, margin: 3.11, errors: 3 },
  kpis7d: { conversations: 14, previous: 11, contacts: 3, resolvedPct: 79, unanswered: 2 },
} as const;

export type SampleClient = (typeof sample.clients)[number];

/** A count as the platform i18n will deliver it. */
export function count(lang: "es" | "en", value: number): string {
  return new Intl.NumberFormat(lang === "es" ? "es-ES" : "en-GB").format(value);
}

export function euro(lang: "es" | "en", value: number): string {
  return new Intl.NumberFormat(lang === "es" ? "es-ES" : "en-GB", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
  }).format(value);
}
