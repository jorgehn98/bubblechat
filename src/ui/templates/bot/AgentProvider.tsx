import { ProviderFields, type ProviderFieldsTexts } from "../ProviderFields";

export type AgentProviderTexts = { provider: ProviderFieldsTexts };

/** As typed or as saved: an empty provider lets OpenRouter choose. */
export type AgentProviderValues = { provider: string; providerMode: "prefer" | "only" };

type AgentProviderProps = {
  values: AgentProviderValues;
  /** The OpenRouter page of the saved model's providers, where the admin copies a slug. */
  providersUrl: string;
  error?: string;
  texts: AgentProviderTexts;
};

/** The optional OpenRouter provider of the bot's models (BOT-D13), with the panel's one provider pattern. */
export function AgentProvider({ values, providersUrl, error, texts }: AgentProviderProps) {
  return (
    <ProviderFields
      names={{ slug: "provider", mode: "providerMode" }}
      values={{ slug: values.provider, mode: values.providerMode }}
      providersUrl={providersUrl}
      error={error}
      texts={texts.provider}
    />
  );
}
