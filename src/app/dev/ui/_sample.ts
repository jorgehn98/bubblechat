// Anonymised sample data for the gallery. Fictional names only: never the
// reference client's. Amounts follow ADR 0013:
// total = fee + (infra + AI × 1.055) × (1 + margin).

export const sample = {
  instance: "BubbleChat",
  whiteLabel: "Agencia Norte (muestra)",
  // A sample white-label logo (a grey rounded square with an N), as a data URL.
  whiteLabelLogo:
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="none" stroke="#6b7280" stroke-width="2.5"/><path d="M8 17V7l8 10V7" fill="none" stroke="#6b7280" stroke-width="2.5" stroke-linejoin="round"/></svg>',
    ),
  client: { name: "Lumbre Norte", coat: "#002d44", legal: "Lumbre Norte S.L. (muestra)" },
  bot: "Faro",
  viewer: "Marta (muestra)",
  admin: "Admin",
  appearances: [
    { name: "Lumbre Norte", domain: "lumbrenorte.example", coat: "#002d44", conversations30d: 41 },
    { name: "Claraluz", domain: "claraluz.example", coat: "#FFCB00", conversations30d: 9 },
    { name: "Contrata Luz", domain: "contrataluz.example", coat: "#3a3c44", conversations30d: 3 },
  ],
  productRefs: ["BOMB-E27-RGB-9W", "TIRA-24V-IP65"],
  clients: [
    { id: "lumbre", name: "Lumbre Norte", coat: "#002d44", bots: ["Faro"], conversations: 16, toDate: 104.37, projected: 115.9, errors: 0 },
    { id: "ribera", name: "Panadería Ribera (muestra)", coat: "#b45309", bots: ["Mostrador", "Encargos"], conversations: 38, toDate: 61.06, projected: 63.7, errors: 3 },
    { id: "sol", name: "Clínica Dental Sol (muestra)", coat: "#0f766e", bots: ["Recepción"], conversations: 22, toDate: 87.14, projected: 106.4, errors: 0 },
    { id: "orbe", name: "Talleres Orbe (muestra)", coat: "#4338ca", bots: ["Citas", "Recambios", "Flotas"], conversations: 7, toDate: 127.16, projected: 147.1, errors: 0 },
  ],
  totals: { bots: 7, conversations: 83, toDate: 379.73, projected: 433.1, fees: 360, cost: 16.63, margin: 3.11, errors: 3 },
  kpis7d: { conversations: 14, previous: 11, contacts: 3, resolvedPct: 79, unanswered: 2 },
} as const;

export type SampleClient = (typeof sample.clients)[number];

export function euro(lang: "es" | "en", value: number): string {
  return new Intl.NumberFormat(lang === "es" ? "es-ES" : "en-GB", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
  }).format(value);
}
