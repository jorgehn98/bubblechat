// A fictitious shop catalogue for measuring `catalogue.search`, and labelled queries over it. Everything is
// generated from a seed, so two runs (or two branches) see the same rows and the same queries. The truth of each query
// comes from the generator's own attributes (type, colour, style, power, the price as a number), never from the search.

/** mulberry32: small and deterministic. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

type Gender = "m" | "f";

interface ProductType {
  code: string;
  name: string;
  plural: string;
  gender: Gender;
  department: string;
  tags: string[];
  uses: [string, string];
  /** Lit products have a power, a colour temperature and a protection rating. */
  lit: boolean;
  basePrice: number;
}

const TYPES: ProductType[] = [
  { code: "LP", name: "Lámpara de pie", plural: "Lámparas de pie", gender: "f", department: "Iluminación interior", tags: ["luz de pie", "lámpara de salón", "pie de salón"], uses: ["salón", "dormitorio"], lit: true, basePrice: 45 },
  { code: "LM", name: "Lámpara de mesa", plural: "Lámparas de mesa", gender: "f", department: "Iluminación interior", tags: ["flexo", "lámpara de escritorio", "lámpara de mesilla"], uses: ["escritorio", "mesilla"], lit: true, basePrice: 25 },
  { code: "AP", name: "Aplique de pared", plural: "Apliques de pared", gender: "m", department: "Iluminación interior", tags: ["luz de pared", "aplique"], uses: ["pasillo", "dormitorio"], lit: true, basePrice: 30 },
  { code: "PL", name: "Plafón de techo", plural: "Plafones de techo", gender: "m", department: "Iluminación interior", tags: ["luz de techo", "plafón LED"], uses: ["cocina", "recibidor"], lit: true, basePrice: 35 },
  { code: "FE", name: "Foco empotrable", plural: "Focos empotrables", gender: "m", department: "Iluminación interior", tags: ["downlight", "ojo de buey"], uses: ["falso techo", "cocina"], lit: true, basePrice: 12 },
  { code: "TL", name: "Tira LED", plural: "Tiras LED", gender: "f", department: "Iluminación interior", tags: ["cinta LED", "led strip"], uses: ["mueble de cocina", "televisor"], lit: true, basePrice: 18 },
  { code: "BL", name: "Bombilla LED", plural: "Bombillas LED", gender: "f", department: "Iluminación interior", tags: ["lámpara LED", "ampolleta"], uses: ["casquillo estándar", "lámpara"], lit: true, basePrice: 5 },
  { code: "PN", name: "Panel LED", plural: "Paneles LED", gender: "m", department: "Iluminación técnica", tags: ["pantalla LED", "luminaria de oficina"], uses: ["oficina", "comercio"], lit: true, basePrice: 40 },
  { code: "PX", name: "Proyector exterior", plural: "Proyectores exteriores", gender: "m", department: "Iluminación exterior", tags: ["foco exterior", "reflector"], uses: ["fachada", "jardín"], lit: true, basePrice: 28 },
  { code: "LC", name: "Lámpara colgante", plural: "Lámparas colgantes", gender: "f", department: "Iluminación interior", tags: ["lámpara de suspensión", "colgante de techo"], uses: ["comedor", "isla de cocina"], lit: true, basePrice: 60 },
  { code: "BS", name: "Baliza solar", plural: "Balizas solares", gender: "f", department: "Iluminación exterior", tags: ["luz solar de jardín", "estaca solar"], uses: ["jardín", "camino"], lit: true, basePrice: 9 },
  { code: "GL", name: "Guirnalda luminosa", plural: "Guirnaldas luminosas", gender: "f", department: "Decoración", tags: ["luces de navidad", "guirnalda LED"], uses: ["terraza", "árbol de navidad"], lit: true, basePrice: 15 },
  { code: "LT", name: "Linterna", plural: "Linternas", gender: "f", department: "Iluminación portátil", tags: ["luz portátil", "linterna recargable"], uses: ["acampada", "emergencias"], lit: true, basePrice: 14 },
  { code: "VT", name: "Ventilador de techo", plural: "Ventiladores de techo", gender: "m", department: "Climatización", tags: ["ventilador con luz", "aspas de techo"], uses: ["dormitorio", "salón"], lit: true, basePrice: 120 },
  { code: "RG", name: "Regleta", plural: "Regletas", gender: "f", department: "Material eléctrico", tags: ["base múltiple", "ladrón de enchufes", "alargador múltiple"], uses: ["escritorio", "televisor"], lit: false, basePrice: 11 },
  { code: "CU", name: "Cargador USB", plural: "Cargadores USB", gender: "m", department: "Material eléctrico", tags: ["adaptador USB", "cargador de móvil"], uses: ["móvil", "tableta"], lit: false, basePrice: 13 },
  { code: "CA", name: "Cable alargador", plural: "Cables alargadores", gender: "m", department: "Material eléctrico", tags: ["prolongador", "extensión eléctrica"], uses: ["taller", "jardín"], lit: false, basePrice: 9 },
  { code: "IN", name: "Interruptor", plural: "Interruptores", gender: "m", department: "Material eléctrico", tags: ["llave de luz", "pulsador"], uses: ["pared", "cabecero"], lit: false, basePrice: 7 },
  { code: "EI", name: "Enchufe inteligente", plural: "Enchufes inteligentes", gender: "m", department: "Domótica", tags: ["smart plug", "enchufe wifi"], uses: ["domótica", "ahorro"], lit: false, basePrice: 16 },
  { code: "DM", name: "Detector de movimiento", plural: "Detectores de movimiento", gender: "m", department: "Domótica", tags: ["sensor de presencia", "sensor PIR"], uses: ["garaje", "escalera"], lit: false, basePrice: 19 },
  { code: "CL", name: "Calefactor", plural: "Calefactores", gender: "m", department: "Climatización", tags: ["estufa eléctrica", "radiador portátil"], uses: ["dormitorio", "oficina"], lit: false, basePrice: 55 },
  { code: "TM", name: "Timbre inalámbrico", plural: "Timbres inalámbricos", gender: "m", department: "Domótica", tags: ["campanilla", "timbre sin cables"], uses: ["puerta", "portal"], lit: false, basePrice: 22 },
  { code: "TS", name: "Termostato", plural: "Termostatos", gender: "m", department: "Climatización", tags: ["cronotermostato", "control de temperatura"], uses: ["calefacción", "caldera"], lit: false, basePrice: 38 },
  { code: "PT", name: "Portalámparas", plural: "Portalámparas", gender: "m", department: "Material eléctrico", tags: ["casquillo", "zócalo de lámpara"], uses: ["lámpara", "techo"], lit: false, basePrice: 4 },
  { code: "TR", name: "Transformador", plural: "Transformadores", gender: "m", department: "Material eléctrico", tags: ["driver LED", "fuente de alimentación"], uses: ["tira LED", "panel"], lit: false, basePrice: 17 },
  { code: "BR", name: "Batería recargable", plural: "Baterías recargables", gender: "f", department: "Energía", tags: ["pila recargable", "acumulador"], uses: ["mando", "juguete"], lit: false, basePrice: 10 },
  { code: "PA", name: "Pila alcalina", plural: "Pilas alcalinas", gender: "f", department: "Energía", tags: ["pilas", "batería desechable"], uses: ["reloj", "mando"], lit: false, basePrice: 3 },
  { code: "MD", name: "Mando a distancia", plural: "Mandos a distancia", gender: "m", department: "Domótica", tags: ["control remoto", "mando universal"], uses: ["televisor", "persiana"], lit: false, basePrice: 14 },
  { code: "CV", name: "Cámara de vigilancia", plural: "Cámaras de vigilancia", gender: "f", department: "Seguridad", tags: ["cámara wifi", "cámara de seguridad"], uses: ["entrada", "jardín"], lit: false, basePrice: 65 },
  { code: "AB", name: "Altavoz bluetooth", plural: "Altavoces bluetooth", gender: "m", department: "Sonido", tags: ["altavoz inalámbrico", "bafle portátil"], uses: ["fiesta", "ducha"], lit: false, basePrice: 35 },
];

const STYLES = [
  { name: "nórdico", category: "Nórdico", tags: ["escandinavo"] },
  { name: "industrial", category: "Industrial", tags: ["loft"] },
  { name: "clásico", category: "Clásico", tags: ["tradicional"] },
  { name: "moderno", category: "Moderno", tags: ["contemporáneo"] },
  { name: "infantil", category: "Infantil", tags: ["para niños"] },
];

const COLORS = [
  { m: "negro", f: "negra", value: "Negro" },
  { m: "blanco", f: "blanca", value: "Blanco" },
  { m: "gris", f: "gris", value: "Gris" },
  { m: "plateado", f: "plateada", value: "Plata" },
  { m: "dorado", f: "dorada", value: "Dorado" },
  { m: "rojo", f: "roja", value: "Rojo" },
  { m: "azul", f: "azul", value: "Azul" },
  { m: "verde", f: "verde", value: "Verde" },
];

const POWERS = [5, 7, 9, 12, 15, 20, 30, 50];
const TEMPERATURES = [
  { kelvin: 2700, name: "luz cálida" },
  { kelvin: 4000, name: "luz neutra" },
  { kelvin: 6500, name: "luz fría" },
];
const PROTECTIONS = ["IP20", "IP20", "IP44", "IP65"];
const MATERIALS = ["aluminio", "acero", "plástico", "madera", "vidrio", "latón"];
const MODELS = ["Arco", "Sena", "Duna", "Vega", "Nilo", "Lira", "Orbe", "Tago", "Brisa", "Faro", "Cima", "Roca", "Alba", "Iris", "Luna", "Mirto", "Nube", "Olmo", "Pino", "Quino", "Rio", "Sauce", "Tilo", "Urano", "Valle", "Yedra", "Zafiro", "Ámbar", "Bruma", "Coral"];
const BRANDS = [
  { code: "LUM", name: "Lumora" },
  { code: "VTX", name: "Voltix" },
  { code: "CSX", name: "Casalux" },
  { code: "BRN", name: "Brillo Norte" },
  { code: "ELC", name: "Elektra Sur" },
  { code: "HOG", name: "Hogaria" },
];
const SOCKETS = ["E27", "E14", "GU10", "GU5.3"];

const FILLER = [
  "Su diseño cuidado encaja en cualquier estancia de la casa y combina con muebles de distintos estilos.",
  "La instalación es sencilla y no necesita herramientas especiales, basta con seguir las instrucciones incluidas.",
  "Todos los componentes han superado controles de calidad y cumplen la normativa europea vigente.",
  "El embalaje es reciclable y protege el producto durante el transporte hasta tu domicilio.",
  "Recomendamos limpiar la superficie con un paño seco y no usar productos abrasivos.",
  "Si tienes dudas sobre la compatibilidad, nuestro equipo de atención al cliente te asesora sin compromiso.",
  "La garantía cubre cualquier defecto de fabricación durante todo el periodo indicado en la ficha.",
  "Pensado para un uso diario intensivo, mantiene sus prestaciones durante años.",
  "Los acabados se revisan uno a uno antes de salir del almacén para asegurar una presentación impecable.",
  "Se entrega con manual en varios idiomas y con todos los accesorios necesarios para el montaje.",
  "Un producto práctico y duradero que mejora el confort de tu hogar o de tu negocio.",
  "Fabricado con procesos que reducen el consumo de energía y el impacto ambiental.",
];

const SPECS: Array<[string, (r: () => number, i: number) => string]> = [
  ["Peso", (r) => `${(0.2 + r() * 6).toFixed(1).replace(".", ",")} kg`],
  ["Alto", (r) => `${Math.round(5 + r() * 170)} cm`],
  ["Ancho", (r) => `${Math.round(3 + r() * 60)} cm`],
  ["Fondo", (r) => `${Math.round(3 + r() * 60)} cm`],
  ["Garantía", (r) => `${[2, 3, 5][Math.floor(r() * 3)]} años`],
  ["EAN", (_, i) => `84${String(1_000_000_000 + i * 7919).slice(0, 11)}`],
  ["Stock", (r) => ["En stock", "En stock", "Bajo pedido", "Agotado"][Math.floor(r() * 4)] as string],
  ["Plazo de entrega", (r) => ["24/48 h", "3-5 días laborables", "7-10 días"][Math.floor(r() * 3)] as string],
  ["Regulable", (r) => (r() < 0.4 ? "Sí" : "No")],
  ["Casquillo", () => ""],
  ["Tensión", (r) => ["230 V", "12 V", "24 V", "5 V"][Math.floor(r() * 4)] as string],
  ["Lúmenes", (r) => `${Math.round(200 + r() * 4000)} lm`],
  ["IRC", (r) => (r() < 0.5 ? ">80" : ">90")],
  ["Vida útil", (r) => `${[15, 25, 30, 50][Math.floor(r() * 4)]}.000 h`],
  ["Clase energética", (r) => "ABCDEFG"[Math.floor(r() * 7)] as string],
  ["Ángulo de apertura", (r) => `${[24, 36, 60, 120][Math.floor(r() * 4)]}°`],
  ["País de origen", (r) => ["España", "Portugal", "Italia", "Alemania", "China"][Math.floor(r() * 5)] as string],
  ["Unidades por caja", (r) => String([1, 2, 4, 6, 10][Math.floor(r() * 5)])],
  ["Peso del embalaje", (r) => `${(0.3 + r() * 7).toFixed(1).replace(".", ",")} kg`],
  ["Certificaciones", (r) => (r() < 0.5 ? "CE, RoHS" : "CE")],
  ["Tipo de cable", (r) => ["Textil", "PVC", "Silicona", "Sin cable"][Math.floor(r() * 4)] as string],
  ["Longitud de cable", (r) => `${(0.5 + r() * 4).toFixed(1).replace(".", ",")} m`],
  ["Interruptor incluido", (r) => (r() < 0.5 ? "Sí" : "No")],
  ["Mando incluido", (r) => (r() < 0.2 ? "Sí" : "No")],
  ["Conectividad", (r) => ["Sin conectividad", "WiFi", "Bluetooth", "Zigbee"][Math.floor(r() * 4)] as string],
  ["Compatible con", (r) => ["—", "Alexa", "Google Home", "Alexa y Google Home"][Math.floor(r() * 4)] as string],
  ["Acabado", (r) => ["Mate", "Brillo", "Satinado", "Texturizado"][Math.floor(r() * 4)] as string],
  ["Montaje", (r) => ["Techo", "Pared", "Suelo", "Sobremesa", "Empotrado"][Math.floor(r() * 5)] as string],
  ["Uso", (r) => (r() < 0.7 ? "Interior" : "Interior y exterior")],
  ["Temperatura de funcionamiento", (r) => `-${Math.round(r() * 20)} a ${Math.round(35 + r() * 15)} °C`],
  ["Frecuencia", () => "50 Hz"],
  ["Factor de potencia", (r) => (0.5 + r() * 0.45).toFixed(2).replace(".", ",")],
  ["Número de luces", (r) => String(1 + Math.floor(r() * 5))],
  ["Diámetro", (r) => `${Math.round(5 + r() * 60)} cm`],
  ["Peso máximo soportado", (r) => `${Math.round(1 + r() * 30)} kg`],
  ["Referencia del fabricante", (r, i) => `MF${(i * 31 + Math.floor(r() * 9)).toString(36).toUpperCase()}`],
  ["Código de familia", (r) => `F${Math.floor(r() * 900 + 100)}`],
  ["Proveedor", (r) => `Distribuciones ${["Alfa", "Beta", "Gamma", "Delta"][Math.floor(r() * 4)]}`],
  ["Precio de coste", (r) => `${(1 + r() * 80).toFixed(2).replace(".", ",")} €`],
  ["Descuento por volumen", (r) => (r() < 0.3 ? "5 % desde 10 unidades" : "No")],
  ["Embalaje", (r) => ["Caja de cartón", "Blíster", "Bolsa"][Math.floor(r() * 3)] as string],
  ["Instrucciones", () => "Incluidas"],
  ["Repuestos", (r) => (r() < 0.3 ? "Disponibles" : "No disponibles")],
  ["Color de la luz", (r) => ["Blanco", "RGB", "Ámbar"][Math.floor(r() * 3)] as string],
  ["Resistencia a impactos", (r) => `IK0${1 + Math.floor(r() * 9)}`],
  ["Altura de instalación", (r) => `${(1 + r() * 4).toFixed(1).replace(".", ",")} m`],
  ["Mantenimiento", () => "Sin mantenimiento"],
  ["Notas", (r) => (r() < 0.2 ? "Edición limitada" : "—")],
];

export const MAIN_COLUMNS = ["Referencia", "Nombre", "Descripción", "Categoría", "Precio", "Marca", "Etiquetas", "Color", "Potencia", "Temperatura de color", "Protección IP", "Material"];

export interface BenchRow {
  ref: string;
  type: number;
  style: number;
  color: number;
  power: number | null;
  kelvin: number | null;
  protection: string | null;
  socket: string;
  /** The price as a number; null when the cell says it must be asked for or is empty. */
  price: number | null;
  name: string;
  cells: string[];
}

/** Spanish money: "1.234,50". */
const spanishMoney = (value: number) => {
  const [whole, cents] = value.toFixed(2).split(".") as [string, string];
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${cents}`;
};

/** The price as a shop would type it, in one of several shapes. */
function priceText(price: number | null, i: number, r: () => number): string {
  if (price === null) return r() < 0.6 ? "Consultar" : "";
  const dot = price.toFixed(2);
  switch (i % 6) {
    case 0:
      return `${spanishMoney(price)} €`;
    case 1:
      return dot;
    case 2:
      return `${spanishMoney(price)} € IVA incl.`;
    case 3:
      return `${dot} EUR`;
    case 4:
      return `PVP ${spanishMoney(price)}€`;
    default:
      return `€${dot}`;
  }
}

/**
 * `rows` rows with `specs` spec columns after the 12 main ones, descriptions of `descriptionChars` characters. `offset`
 * keeps references unique across several calls for the same bot.
 */
export function generateRows(options: { seed: number; rows: number; specs: number; descriptionChars: [number, number]; offset?: number }): { headers: string[]; rows: BenchRow[] } {
  const r = seeded(options.seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(r() * items.length)] as T;
  const specs = SPECS.slice(0, options.specs);
  const headers = [...MAIN_COLUMNS, ...specs.map(([label]) => label)];
  const rows: BenchRow[] = [];
  for (let n = 0; n < options.rows; n++) {
    const i = n + (options.offset ?? 0);
    const typeIndex = i % TYPES.length;
    const type = TYPES[typeIndex] as ProductType;
    const styleIndex = Math.floor(r() * STYLES.length);
    const style = STYLES[styleIndex] as (typeof STYLES)[number];
    const colorIndex = Math.floor(r() * COLORS.length);
    const color = COLORS[colorIndex] as (typeof COLORS)[number];
    const brand = pick(BRANDS);
    const model = pick(MODELS);
    const material = pick(MATERIALS);
    const power = type.lit ? pick(POWERS) : null;
    const temperature = type.lit ? pick(TEMPERATURES) : null;
    const protection = type.lit ? pick(PROTECTIONS) : null;
    const socket = pick(SOCKETS);
    const ref = `${brand.code}-${type.code}-${String(10_000 + i)}`;
    const name = `${type.name} ${model}${power === null ? "" : ` ${power} W`} ${color[type.gender]}`;
    const priced = r() >= 0.05;
    const price = priced ? Math.round(type.basePrice * (1 + (power ?? 0) / 40) * (0.6 + r() * 0.9) * 100) / 100 : null;

    const sentences = [
      `${name}, de la marca ${brand.name}.`,
      `${type.name} de estilo ${style.name} fabricad${type.gender === "f" ? "a" : "o"} en ${material}, en color ${color[type.gender]}.`,
      `Ideal para ${type.uses[0]} y ${type.uses[1]}.`,
    ];
    if (temperature && power !== null) sentences.push(`Con ${power} W ofrece ${temperature.name} de ${temperature.kelvin} K.`);
    if (protection === "IP44") sentences.push("Su protección IP44 la hace apta para el baño y otras zonas húmedas.");
    if (protection === "IP65") sentences.push("Con protección IP65 resiste la lluvia y el polvo: apta para exterior.");
    const [low, high] = options.descriptionChars;
    const target = low + Math.floor(r() * (high - low));
    let description = sentences.join(" ");
    while (description.length < target) description += ` ${pick(FILLER)}`;

    const tags = [...type.tags, ...style.tags, ...(protection === "IP44" ? ["baño"] : []), ...(protection === "IP65" ? ["exterior"] : [])];
    const cells = [
      ref,
      name,
      description,
      `${type.department} / ${type.plural} / ${style.category}`,
      priceText(price, i, r),
      brand.name,
      tags.join(", "),
      color.value,
      power === null ? "" : `${power} W`,
      temperature === null ? "" : `${temperature.kelvin}K (${temperature.name})`,
      protection ?? "",
      material,
      ...specs.map(([label, value]) => (label === "Casquillo" ? socket : value(r, i))),
    ];
    rows.push({ ref, type: typeIndex, style: styleIndex, color: colorIndex, power, kelvin: temperature?.kelvin ?? null, protection, socket, price, name, cells });
  }
  return { headers, rows };
}

/** What a model would send with the redesigned tool: the words left after moving the constraints to their parameters. */
export interface ToolCall {
  query?: string;
  minPrice?: number;
  maxPrice?: number;
  category?: string;
  sort?: "price_asc" | "price_desc";
}

export type QueryGroup = "exact_ref" | "partial_ref" | "name" | "natural" | "synonym" | "price" | "typo" | "price_some_words" | "listing" | "absent";

export interface LabelledQuery {
  group: QueryGroup;
  /** What a model sends to the tool of 1.0.5, which only has a query. */
  query: string;
  /** What it sends to the redesigned tool; the same query when absent. */
  call?: ToolCall;
  /** The references that answer it; recall@k is the share of min(k, relevant) found in the first k. */
  relevant: string[];
}

const typeOf = (code: string) => TYPES.findIndex((type) => type.code === code);
const colorWord = (type: number, color: number) => (COLORS[color] as (typeof COLORS)[number])[(TYPES[type] as ProductType).gender];
const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** The listings measured on the other bot too: its 50,000 rows are the most a listing reads. */
export const NOISE_LISTINGS: ToolCall[] = [{}, { sort: "price_asc" }, { category: "lámparas de pie" }, { category: "climatización", sort: "price_desc" }];

/** Builds the labelled queries over the measured bot's rows. */
export function labelledQueries(rows: readonly BenchRow[], seed: number): LabelledQuery[] {
  const r = seeded(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(r() * items.length)] as T;
  const queries: LabelledQuery[] = [];
  const refsWhere = (test: (row: BenchRow) => boolean) => rows.filter(test).map((row) => row.ref);
  const extreme = (test: (row: BenchRow) => boolean, n: number, direction: 1 | -1) =>
    rows
      .filter((row) => row.price !== null && test(row))
      .toSorted((a, b) => direction * ((a.price as number) - (b.price as number)))
      .slice(0, n)
      .map((row) => row.ref);

  for (let n = 0; n < 12; n++) {
    const row = pick(rows);
    queries.push({ group: "exact_ref", query: row.ref, relevant: [row.ref] });
  }
  for (let n = 0; n < 10; n++) {
    const row = pick(rows);
    const [, code, number] = row.ref.split("-") as [string, string, string];
    queries.push({ group: "partial_ref", query: n % 2 === 0 ? number : `${code.toLowerCase()}${number}`, relevant: [row.ref] });
  }
  for (let n = 0; n < 14; n++) {
    const row = pick(rows);
    const query = n % 2 === 0 ? row.name : fold(row.name).replace(/ (\d+) w /, " $1w ");
    queries.push({ group: "name", query, relevant: refsWhere((other) => fold(other.name) === fold(row.name)) });
  }

  // Needs as a model would put them: the product, its colour, style or use, and the words around them.
  const natural: Array<{ query: string; call: ToolCall; test: (row: BenchRow) => boolean }> = [];
  for (let n = 0; n < 6; n++) {
    const row = pick(rows.filter((candidate) => (TYPES[candidate.type] as ProductType).lit));
    const type = TYPES[row.type] as ProductType;
    const style = STYLES[row.style] as (typeof STYLES)[number];
    const color = colorWord(row.type, row.color);
    natural.push({
      query: `${type.name.toLowerCase()} ${color} de estilo ${style.name} para el ${type.uses[0]}`,
      call: { query: `${type.name.toLowerCase()} ${color} ${style.name}` },
      test: (other) => other.type === row.type && other.color === row.color && other.style === row.style,
    });
  }
  for (let n = 0; n < 5; n++) {
    const row = pick(rows.filter((candidate) => candidate.power !== null && candidate.kelvin !== null));
    const type = TYPES[row.type] as ProductType;
    const temperature = TEMPERATURES.find((entry) => entry.kelvin === row.kelvin) as (typeof TEMPERATURES)[number];
    natural.push({
      query: `necesito un${type.gender === "f" ? "a" : ""} ${type.name.toLowerCase()} de ${row.power} W con ${temperature.name}`,
      call: { query: `${type.name.toLowerCase()} ${row.power} W ${temperature.name}` },
      test: (other) => other.type === row.type && other.power === row.power && other.kelvin === row.kelvin,
    });
  }
  natural.push(
    { query: "algo para iluminar el baño que aguante la humedad", call: { query: "baño IP44" }, test: (row) => row.protection === "IP44" },
    { query: "luz para el jardín que resista la lluvia", call: { query: "exterior IP65" }, test: (row) => row.protection === "IP65" },
    { query: "bombilla led E27 de luz cálida", call: { query: "bombilla LED E27 luz cálida" }, test: (row) => row.type === typeOf("BL") && row.socket === "E27" && row.kelvin === 2700 },
    { query: "lámpara de mesa infantil azul", call: { query: "lámpara de mesa infantil azul" }, test: (row) => row.type === typeOf("LM") && row.style === 4 && row.color === 6 },
    { query: "cargadores usb blancos", call: { query: "cargador USB blanco" }, test: (row) => row.type === typeOf("CU") && row.color === 1 },
  );
  for (const need of natural) queries.push({ group: "natural", query: need.query, call: need.call, relevant: refsWhere(need.test) });

  // Words of the «Etiquetas» column, not of the product's name.
  const synonyms: Array<[string, string, number | null]> = [
    ["ladrón de enchufes", "RG", 1],
    ["ojo de buey", "FE", 0],
    ["downlight", "FE", 1],
    ["smart plug", "EI", null],
    ["estufa eléctrica", "CL", 0],
    ["flexo", "LM", 2],
    ["sensor de presencia", "DM", null],
    ["control remoto", "MD", 0],
    ["luces de navidad", "GL", 5],
    ["cinta LED", "TL", null],
    ["pila recargable", "BR", 1],
    ["campanilla", "TM", 6],
  ];
  for (const [words, code, color] of synonyms) {
    const type = typeOf(code);
    queries.push({
      group: "synonym",
      query: color === null ? words : `${words} ${colorWord(type, color)}`,
      relevant: refsWhere((row) => row.type === type && (color === null || row.color === color)),
    });
  }

  // Constraints a model can put in parameters: a price ceiling or range, the cheapest, the dearest.
  const priced: Array<{ query: string; call: ToolCall; relevant: string[] }> = [];
  for (const [code, ceiling] of [["LP", 40], ["RG", 8], ["CV", 60], ["VT", 150], ["BL", 4], ["AB", 30]] as const) {
    const type = typeOf(code);
    const name = (TYPES[type] as ProductType).name.toLowerCase();
    priced.push({
      query: `${name} de menos de ${ceiling} euros`,
      call: { query: name, maxPrice: ceiling },
      relevant: refsWhere((row) => row.type === type && row.price !== null && row.price <= ceiling),
    });
  }
  for (const [code, low, high] of [["CL", 40, 70], ["PN", 30, 50]] as const) {
    const type = typeOf(code);
    const name = (TYPES[type] as ProductType).name.toLowerCase();
    priced.push({
      query: `${name} entre ${low} y ${high} €`,
      call: { query: name, minPrice: low, maxPrice: high },
      relevant: refsWhere((row) => row.type === type && row.price !== null && row.price >= low && row.price <= high),
    });
  }
  for (const code of ["RG", "TL"] as const) {
    const type = typeOf(code);
    const name = (TYPES[type] as ProductType).name.toLowerCase();
    priced.push({ query: `${name} más barata`, call: { query: name, sort: "price_asc" }, relevant: extreme((row) => row.type === type, 3, 1) });
  }
  for (const code of ["VT", "CV"] as const) {
    const type = typeOf(code);
    const name = (TYPES[type] as ProductType).name.toLowerCase();
    priced.push({ query: `${name} más cara`, call: { query: name, sort: "price_desc" }, relevant: extreme((row) => row.type === type, 3, -1) });
  }
  for (const entry of priced) queries.push({ group: "price", ...entry });

  // A price order on a query no row holds whole («turquesa» is in no row): it falls to the word tier, and the cheapest
  // must be the cheapest of the rows that match best, not of every row with one common word.
  for (const code of ["LP", "VT"] as const) {
    const type = typeOf(code);
    const name = (TYPES[type] as ProductType).name.toLowerCase();
    queries.push({
      group: "price_some_words",
      query: `${name} turquesa barata`,
      call: { query: `${name} turquesa`, sort: "price_asc" },
      relevant: extreme((row) => row.type === type, 3, 1),
    });
  }

  // No words: the catalogue listed by its filters and order alone (the listing reads every row of the bot).
  const inDepartment = (department: string) => (row: BenchRow) => (TYPES[row.type] as ProductType).department === department;
  queries.push(
    { group: "listing", query: "", call: {}, relevant: [] },
    { group: "listing", query: "", call: { sort: "price_asc" }, relevant: extreme(() => true, 3, 1) },
    { group: "listing", query: "", call: { category: "lámparas de pie" }, relevant: refsWhere((row) => row.type === typeOf("LP")) },
    { group: "listing", query: "", call: { category: "climatización", sort: "price_desc" }, relevant: extreme(inDepartment("Climatización"), 3, -1) },
    { group: "listing", query: "", call: { category: "iluminación interior", sort: "price_asc" }, relevant: extreme(inDepartment("Iluminación interior"), 3, 1) },
  );

  const typos: Array<[string, (row: BenchRow) => boolean]> = [
    ["lampara de pei negra", (row) => row.type === typeOf("LP") && row.color === 0],
    ["regleta blnca", (row) => row.type === typeOf("RG") && row.color === 1],
    ["bonbilla led", (row) => row.type === typeOf("BL")],
    ["ventlador de techo", (row) => row.type === typeOf("VT")],
    ["aplqiue de pared negro", (row) => row.type === typeOf("AP") && row.color === 0],
    ["camara de vigilnacia", (row) => row.type === typeOf("CV")],
    ["termostat gris", (row) => row.type === typeOf("TS") && row.color === 2],
    ["proyecor exterior", (row) => row.type === typeOf("PX")],
    ["detctor de movimiento", (row) => row.type === typeOf("DM")],
    ["guirnalda lumniosa roja", (row) => row.type === typeOf("GL") && row.color === 5],
  ];
  for (const [query, test] of typos) queries.push({ group: "typo", query, relevant: refsWhere(test) });
  // «¿Tenéis X?» of something the shop does not sell: no word of the query is in any row, so the answer is none, with
  // the words named (missingWords). In 1.0.6 these ran out of the 3 s in production: each row's whole text was compared.
  const absent: ToolCall[] = [
    { query: "aspiradora" },
    { query: "aspiradoras" },
    { query: "robot aspirador" },
    { query: "holográfico" },
    { query: "holograma" },
    { query: "freidora de aire" },
    { query: "cafetera" },
    { query: "bicicleta estática" },
    { query: "colchón viscoelástico" },
    { query: "vela" },
    { query: "inalámbrica", category: "lámparas de mesa" },
    { query: "patinete", sort: "price_asc" },
  ];
  for (const call of absent) queries.push({ group: "absent", query: call.query ?? "", call, relevant: [] });

  for (let n = 0; n < 2; n++) {
    const row = pick(rows);
    const [brand, code, number] = row.ref.split("-") as [string, string, string];
    // Two letters of the brand swapped: "VTX" → "VXT".
    queries.push({ group: "typo", query: `${brand[0]}${brand[2]}${brand[1]}-${code}-${number}`, relevant: [row.ref] });
  }
  return queries;
}