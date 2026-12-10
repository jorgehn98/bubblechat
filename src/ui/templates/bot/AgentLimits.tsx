import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import styles from "./bot.module.css";

/** The levels OpenRouter takes as `reasoning.effort`, sent exactly as chosen. */
export const REASONING_EFFORTS = ["max", "xhigh", "high", "medium", "low", "minimal", "none"] as const;
export type ReasoningEffortKey = (typeof REASONING_EFFORTS)[number];

export const LIMIT_KEYS = ["maxOutputTokens", "turnTimeoutSeconds", "toolTimeoutSeconds", "maxSteps", "maxToolCalls", "historyMessages", "mcpConcurrentCalls"] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

export type AgentLimitsTexts = {
  reasoning: {
    label: string;
    help: string;
    /** The first option: nothing is sent and the model decides. */
    default: string;
    options: Record<ReasoningEffortKey, string>;
  };
  limits: {
    title: string;
    help: string;
    /** Placeholder of a limit that is off. */
    off: string;
  } & Record<LimitKey, { label: string; help: string }>;
};

/** As typed or as saved: an empty string is "not set". */
export type AgentLimitValues = { reasoningEffort: string } & Record<LimitKey, string>;

export type AgentLimitErrors = Partial<Record<"reasoningEffort" | LimitKey, string>>;

type AgentLimitsProps = {
  values: AgentLimitValues;
  errors?: AgentLimitErrors;
  texts: AgentLimitsTexts;
};

/**
 * The agent's optional settings, for the bot's Agente tab: the reasoning effort and a block of limits. Every one is off
 * unless it is filled in, and an off setting sends or applies nothing. Renders into the caller's `.fields` stack.
 */
export function AgentLimits({ values, errors, texts }: AgentLimitsProps) {
  const { reasoning, limits } = texts;
  return (
    <>
      <Field label={reasoning.label} help={reasoning.help} error={errors?.reasoningEffort}>
        {(p) => (
          <Select {...p} name="reasoningEffort" defaultValue={values.reasoningEffort}>
            <option value="">{reasoning.default}</option>
            {REASONING_EFFORTS.map((effort) => (
              <option key={effort} value={effort}>
                {reasoning.options[effort]}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <fieldset className={styles.limits}>
        <legend className={styles.label}>{limits.title}</legend>
        <p className={styles.helpText}>{limits.help}</p>
        {LIMIT_KEYS.map((key) => (
          <Field key={key} label={limits[key].label} help={limits[key].help} error={errors?.[key]}>
            {(p) => <Input {...p} name={key} inputMode="numeric" autoComplete="off" defaultValue={values[key]} placeholder={limits.off} />}
          </Field>
        ))}
      </fieldset>
    </>
  );
}
