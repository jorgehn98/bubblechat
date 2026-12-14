import type { AgentConfigPatch, AgentSettings } from "@/cores/bots";
import { readProviderFields } from "@/ui/templates/ProviderFields";

/** The optional settings that go in the Agente tab as numbers; each is empty when it is off. */
export const LIMIT_FIELDS = ["maxOutputTokens", "turnTimeoutSeconds", "toolTimeoutSeconds", "maxSteps", "maxToolCalls", "historyMessages", "mcpConcurrentCalls"] as const;

export type AgentFormValues = {
  systemPrompt: string;
  model: string;
  fallbackModels: string[];
  zdr: boolean;
  /** Empty: the model decides. */
  reasoningEffort: string;
  /** Empty: OpenRouter chooses the provider. */
  provider: string;
  providerMode: "prefer" | "only";
  /** One host per line. */
  imageHosts: string;
} & Record<(typeof LIMIT_FIELDS)[number], string>;

/** The saved settings as the form shows them: an empty string for what is not set. */
export function agentFormValues(settings: AgentSettings): AgentFormValues {
  return {
    systemPrompt: settings.systemPrompt,
    model: settings.model,
    fallbackModels: settings.fallbackModels,
    zdr: settings.zdr,
    reasoningEffort: settings.reasoningEffort ?? "",
    provider: settings.provider ?? "",
    providerMode: settings.providerOnly ? "only" : "prefer",
    imageHosts: settings.imageHosts.join("\n"),
    ...Object.fromEntries(LIMIT_FIELDS.map((field) => [field, settings[field] === null ? "" : String(settings[field])])),
  } as AgentFormValues;
}

/** An empty field is "not set"; anything else goes to the core, where what is not a whole number is `invalid` ("1e3" and "0x10" are not typed whole numbers, whatever `Number` makes of them). */
const optional = (typed: string) => {
  const trimmed = typed.trim();
  if (trimmed === "") return null;
  return /^-?\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
};

/** What the Agente form posted: as typed (to show it again after an error) and as the core takes it. */
export function readAgentForm(formData: FormData): { values: AgentFormValues; patch: AgentConfigPatch } {
  const text = (name: string) => String(formData.get(name) ?? "");
  const provider = readProviderFields(formData, { slug: "provider", mode: "providerMode" });
  const values = {
    systemPrompt: text("systemPrompt"),
    model: text("model"),
    // The inputs left empty are not models.
    fallbackModels: formData.getAll("fallbackModels").map(String).filter((model) => model.trim() !== ""),
    // The switch posts "on" only while it is on.
    zdr: formData.get("zdr") === "on",
    reasoningEffort: text("reasoningEffort"),
    provider: provider.values.slug,
    providerMode: provider.values.mode,
    imageHosts: text("imageHosts"),
    ...Object.fromEntries(LIMIT_FIELDS.map((field) => [field, text(field)])),
  } as AgentFormValues;
  return {
    values,
    patch: {
      systemPrompt: values.systemPrompt,
      model: values.model,
      fallbackModels: values.fallbackModels,
      zdr: values.zdr,
      reasoningEffort: (values.reasoningEffort || null) as AgentConfigPatch["reasoningEffort"],
      provider: provider.provider,
      providerOnly: provider.providerOnly,
      imageHosts: values.imageHosts.split(/\r?\n/).map((host) => host.trim()).filter(Boolean),
      ...Object.fromEntries(LIMIT_FIELDS.map((field) => [field, optional(values[field])])),
    },
  };
}
