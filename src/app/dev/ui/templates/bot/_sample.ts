import { models } from "../_sample-b";

export { appearances, faroConversations, models } from "../_sample-b";

export const kpiValues: Array<{ value: number; unit?: string }> = [{ value: 14 }, { value: 79, unit: "%" }, { value: 2 }, { value: 23 }];

export const agentValues = {
  systemPrompt:
    "Eres Faro, el asistente de {{brand_name}}. Respondes en {{language}} a instaladores y particulares sobre iluminación LED: stock, precios sin IVA, manuales y cortes a medida.\n\nUsa las herramientas para consultar el catálogo (por ejemplo BOMB-E27-RGB-9W o TIRA-24V-IP65) y no inventes referencias. Si no sabes algo, ofrece pasar la consulta al equipo.",
  model: models[0]!.id,
  fallbackModels: [models[1]!.id, models[2]!.id],
  zdr: false,
};
