// The saved webhook the gallery shows. Fictional: an invented brand and a host that does not exist.
import type { ToolEditorValues } from "@/ui/templates/tools/webhook-editor";
import { EXAMPLE_SCHEMA } from "@/ui/templates/tools/webhook-editor";

export const webhookUrl = "https://hooks.ciclosalameda.example/stock";

/** A tool that does not exist yet: off until it has been tested, with the example schema to edit. */
export const newTool: ToolEditorValues = {
  name: "",
  description: "",
  method: "POST",
  url: "",
  headers: [],
  inputSchema: EXAMPLE_SCHEMA,
  context: [],
  timeoutSeconds: "10",
  personalData: false,
  recordFields: [],
  enabled: false,
};

/** A saved tool: a secret header as the core reads it back (a name, never a value) and a plain one. */
export const savedTool: ToolEditorValues = {
  name: "check_stock",
  description: "Check the units in stock of a product of the catalogue. Use search_catalogue first to confirm the reference.",
  method: "POST",
  url: webhookUrl,
  headers: [
    { name: "Authorization", secret: true },
    { name: "X-Source", secret: false, value: "bubblechat" },
  ],
  inputSchema: EXAMPLE_SCHEMA,
  context: [{ key: "visitor_id", source: "conversation_id" }],
  timeoutSeconds: "10",
  personalData: false,
  recordFields: ["reference"],
  enabled: true,
};

/** A schema outside the accepted subset: a nested object. */
export const nestedSchema = JSON.stringify(
  {
    type: "object",
    properties: {
      reference: { type: "string", maxLength: 40 },
      address: { type: "object", properties: { city: { type: "string" } } },
    },
    required: ["reference"],
  },
  null,
  2,
);

export const testInput = JSON.stringify({ reference: "CA-2041", quantity: 2 }, null, 2);
export const badTestInput = JSON.stringify({ quantity: 500 }, null, 2);
export const preview = JSON.stringify({ ok: true, reference: "CA-2041", stock: 14, warehouse: "Norte" }, null, 2);

export const limits = {
  reserved: "search_knowledge, search_catalogue, get_catalogue_item, begin_contact, save_contact",
  maxActive: "20",
  maxProperties: "20",
  maxContext: "4",
  timeoutMin: "1",
  timeoutMax: "20",
};
