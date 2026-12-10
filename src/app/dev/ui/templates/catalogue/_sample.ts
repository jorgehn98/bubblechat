// Sample catalogue of Faro (Lumbre Norte). Fictional references and products
// only. Cells are content, so they stay in Spanish in both languages; counts
// and dates arrive preformatted per language, as the platform i18n will.
import type { CatalogueColumn } from "@/ui/templates/catalogue/CatalogueTemplate";

import type { Lang } from "../../_copy";
import { count } from "../../_sample";

export const REF_KEY = "referencia";

export const columns: CatalogueColumn[] = [
  { key: "referencia", label: "Referencia", agentVisible: true, searchable: true },
  { key: "nombre", label: "Nombre", agentVisible: true, searchable: true },
  { key: "familia", label: "Familia", agentVisible: true, searchable: true },
  { key: "potencia", label: "Potencia", agentVisible: true, searchable: false },
  { key: "precio_sin_iva", label: "Precio sin IVA", agentVisible: true, searchable: false },
  { key: "stock", label: "Stock", agentVisible: true, searchable: false },
  { key: "precio_coste", label: "Precio de coste", agentVisible: false, searchable: false },
  { key: "descripcion", label: "Descripción", agentVisible: true, searchable: true },
];

type Cells = Record<string, string | undefined>;

export const rows: Array<{ id: string; cells: Cells }> = [
  {
    id: "r1",
    cells: {
      referencia: "BOMB-E27-RGB-9W",
      nombre: "Bombilla E27 RGB 9 W",
      familia: "Bombillas",
      potencia: "9 W",
      precio_sin_iva: "7,90 €",
      stock: "412",
      precio_coste: "3,10 €",
      descripcion: "Bombilla LED E27 con color RGB y blanco cálido regulable desde el mando o la app. 806 lm.",
    },
  },
  {
    id: "r2",
    cells: {
      referencia: "TIRA-24V-IP65",
      nombre: "Tira LED 24 V IP65 (5 m)",
      familia: "Tiras",
      potencia: "14,4 W/m",
      precio_sin_iva: "38,50 €",
      stock: "96",
      precio_coste: "17,20 €",
      descripcion: "Tira flexible para exterior con protección IP65. Corte cada 10 cm.",
    },
  },
  {
    id: "r3",
    cells: {
      referencia: "PANEL-600-40W",
      nombre: "Panel LED 600 × 600 40 W",
      familia: "Paneles",
      potencia: "40 W",
      precio_sin_iva: "24,90 €",
      stock: "0",
      precio_coste: "11,40 €",
      descripcion:
        "Panel para falso techo de 600 × 600 mm, 4.000 K, UGR < 19, con driver incluido. Apto para oficinas y aulas; no regulable salvo con el driver DALI que se vende aparte.",
    },
  },
  {
    id: "r4",
    cells: {
      referencia: "DOWN-COB-12W",
      nombre: "Downlight COB 12 W",
      familia: "Downlights",
      potencia: "12 W",
      precio_sin_iva: "12,40 €",
      stock: "58",
      precio_coste: "5,60 €",
      descripcion: "Empotrable orientable, corte de 75 mm.",
    },
  },
  {
    id: "r5",
    cells: {
      referencia: "FOCO-GU10-5W",
      nombre: "Foco GU10 5 W",
      familia: "Bombillas",
      potencia: "5 W",
      precio_sin_iva: "2,95 €",
      stock: "1.230",
      precio_coste: "1,05 €",
      descripcion: undefined,
    },
  },
  {
    id: "r6",
    cells: {
      referencia: "TIRA-12V-RGB",
      nombre: "Tira LED 12 V RGB (5 m)",
      familia: "Tiras",
      potencia: "7,2 W/m",
      precio_sin_iva: "21,00 €",
      stock: "34",
      precio_coste: "9,30 €",
      descripcion: "Tira de interior, con controlador y mando.",
    },
  },
  {
    id: "r7",
    cells: {
      referencia: "PROY-50W-IP66",
      nombre: "Proyector 50 W IP66",
      familia: "Exterior",
      potencia: "50 W",
      precio_sin_iva: "29,90 €",
      stock: "17",
      precio_coste: "13,80 €",
      descripcion: "Proyector de aluminio para fachadas y patios.",
    },
  },
  {
    id: "r8",
    cells: {
      referencia: "DRIVER-24V-100W",
      nombre: "Fuente 24 V 100 W",
      familia: "Fuentes",
      potencia: "100 W",
      precio_sin_iva: "26,70 €",
      stock: "41",
      precio_coste: undefined,
      descripcion: "Fuente de alimentación para tiras de 24 V. IP20.",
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
export const fileColumns = ["referencia", "nombre", "familia", "potencia", "precio_sin_iva", "stock", "descripcion", "garantia"];

export const sampleRows: string[][] = [
  ["BOMB-E27-RGB-9W", "Bombilla E27 RGB 9 W", "Bombillas", "9 W", "7,90", "398", "Bombilla LED E27 con color RGB…", "2 años"],
  ["TIRA-24V-IP65", "Tira LED 24 V IP65 (5 m)", "Tiras", "14,4 W/m", "38,50", "96", "Tira flexible para exterior…", "3 años"],
  ["PANEL-600-40W", "Panel LED 600 × 600 40 W", "Paneles", "40 W", "23,90", "120", "Panel para falso techo…", "5 años"],
  ["DOWN-COB-12W", "Downlight COB 12 W", "Downlights", "12 W", "12,40", "58", "", "2 años"],
  ["PERFIL-ALU-2M", "Perfil de aluminio 2 m", "Perfiles", "", "9,80", "210", "Perfil con difusor opal para tiras.", ""],
];