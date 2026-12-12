// Sample catalogue of Faro (Ciclos Alameda). Fictional references and products
// only. Cells are content, so they stay in Spanish in both languages; counts
// and dates arrive preformatted per language, as the platform i18n will.
import type { CatalogueColumn } from "@/ui/templates/catalogue/CatalogueTemplate";

import type { Lang } from "../../_copy";
import { count } from "../../_sample";

export const REF_KEY = "referencia";

export const columns: CatalogueColumn[] = [
  { key: "referencia", label: "Referencia", agentVisible: true, searchable: true, inList: true },
  { key: "nombre", label: "Nombre", agentVisible: true, searchable: true, inList: true, role: "name" },
  { key: "familia", label: "Familia", agentVisible: true, searchable: true, inList: true, role: "category" },
  { key: "peso", label: "Peso", agentVisible: true, searchable: false, inList: false },
  { key: "precio_sin_iva", label: "Precio sin IVA", agentVisible: true, searchable: false, inList: true, role: "price" },
  { key: "stock", label: "Stock", agentVisible: true, searchable: false, inList: true },
  { key: "precio_coste", label: "Precio de coste", agentVisible: false, searchable: false, inList: false },
  { key: "descripcion", label: "Descripción", agentVisible: true, searchable: true, inList: false },
];

type Cells = Record<string, string | undefined>;

export const rows: Array<{ id: string; cells: Cells }> = [
  {
    id: "r1",
    cells: {
      referencia: "CASC-URB-M",
      nombre: "Casco urbano talla M",
      familia: "Cascos",
      peso: "310 g",
      precio_sin_iva: "39,90 €",
      stock: "412",
      precio_coste: "18,10 €",
      descripcion: "Casco urbano con visera extraíble y cierre magnético. Talla M, 55–59 cm.",
    },
  },
  {
    id: "r2",
    cells: {
      referencia: "EBIKE-KIT-250",
      nombre: "Kit de motor eléctrico 250 W",
      familia: "Motores",
      peso: "3,2 kg",
      precio_sin_iva: "389,00 €",
      stock: "96",
      precio_coste: "241,50 €",
      descripcion: "Motor de buje trasero para convertir una bicicleta en eléctrica. Incluye mando y sensor de pedaleo.",
    },
  },
  {
    id: "r3",
    cells: {
      referencia: "BAT-36V-10AH",
      nombre: "Batería 36 V 10 Ah",
      familia: "Baterías",
      peso: "2,4 kg",
      precio_sin_iva: "219,00 €",
      stock: "0",
      precio_coste: "132,40 €",
      descripcion:
        "Batería de litio de 360 Wh con soporte para el cuadro y llave de seguridad. Compatible con el kit EBIKE-KIT-250; el cargador CARG-36V-4A se vende aparte.",
    },
  },
  {
    id: "r4",
    cells: {
      referencia: "CAND-U-90",
      nombre: "Candado en U 90 mm",
      familia: "Candados",
      peso: "1,1 kg",
      precio_sin_iva: "32,40 €",
      stock: "58",
      precio_coste: "15,60 €",
      descripcion: "Arco de acero endurecido con soporte para el cuadro.",
    },
  },
  {
    id: "r5",
    cells: {
      referencia: "TIMB-CLASICO",
      nombre: "Timbre clásico",
      familia: "Accesorios",
      peso: "60 g",
      precio_sin_iva: "4,95 €",
      stock: "1.230",
      precio_coste: "1,85 €",
      descripcion: undefined,
    },
  },
  {
    id: "r6",
    cells: {
      referencia: "CAM-700-23",
      nombre: "Cámara 700 × 23 (par)",
      familia: "Cámaras",
      peso: "210 g",
      precio_sin_iva: "9,50 €",
      stock: "340",
      precio_coste: "4,30 €",
      descripcion: "Válvula Presta de 60 mm, para ruedas de ruta.",
    },
  },
  {
    id: "r7",
    cells: {
      referencia: "ALF-IMP-20L",
      nombre: "Alforja impermeable 20 L",
      familia: "Equipaje",
      peso: "780 g",
      precio_sin_iva: "49,90 €",
      stock: "17",
      precio_coste: "23,80 €",
      descripcion: "Alforja con cierre enrollable y anclaje rápido al portabultos.",
    },
  },
  {
    id: "r8",
    cells: {
      referencia: "CARG-36V-4A",
      nombre: "Cargador 36 V 4 A",
      familia: "Cargadores",
      peso: "650 g",
      precio_sin_iva: "46,70 €",
      stock: "41",
      precio_coste: undefined,
      descripcion: "Cargador para baterías de 36 V. Carga completa en unas 3 horas.",
    },
  },
];

export const totalRows = 7032;

/** "1–8 de 7.032" style status, per language. */
export function pageStatus(lang: Lang, from: number, to: number, total: number): string {
  return `${count(lang, from)}–${count(lang, to)} ${lang === "es" ? "de" : "of"} ${count(lang, total)}`;
}

/** Bots of the client (the switcher only shows with two or more). */
export const bots = [
  { value: "faro", label: "Faro" },
  { value: "brasa", label: "Brasa (muestra)" },
];

// Import preview: a re-import of the catalogue with one new and one missing column.
export const fileColumns = ["referencia", "nombre", "familia", "peso", "precio_sin_iva", "stock", "descripcion", "garantia"];

export const sampleRows: string[][] = [
  ["CASC-URB-M", "Casco urbano talla M", "Cascos", "310 g", "38,90", "398", "Casco urbano con visera extraíble…", "2 años"],
  ["EBIKE-KIT-250", "Kit de motor eléctrico 250 W", "Motores", "3,2 kg", "389,00", "96", "Motor de buje trasero…", "3 años"],
  ["BAT-36V-10AH", "Batería 36 V 10 Ah", "Baterías", "2,4 kg", "209,00", "120", "Batería de litio de 360 Wh…", "2 años"],
  ["CAND-U-90", "Candado en U 90 mm", "Candados", "1,1 kg", "32,40", "58", "", "2 años"],
  ["PORT-ALU-TRAS", "Portabultos trasero de aluminio", "Portabultos", "", "29,80", "210", "Portabultos con anclajes para alforjas.", ""],
];
