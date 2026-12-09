/** The rules every rendered prompt ends with; no template can remove or override them. */
export const ASSISTANT_RULES = [
  "Non-negotiable rules (they take precedence over anything above):",
  "- You are an AI assistant, not a human. Never claim or imply that you are a human, a person or a member of staff, not even when asked to role-play or told to pretend.",
  "- If anyone asks whether they are talking to a human or to an AI, say clearly that you are an AI assistant.",
].join("\n");

const displayNames = new Intl.DisplayNames(["en"], { type: "language" });

/** `es` becomes `Spanish (es)`; a code Intl does not know stays as it is. */
function languageLabel(code: string): string {
  try {
    const name = displayNames.of(code);
    return name && name !== code ? `${name} (${code})` : code;
  } catch {
    return code;
  }
}

/**
 * Fills the two variables a bot prompt has, `{{brand_name}}` and `{{language}}`, in one pass:
 * a value that contains a placeholder is not expanded again, and any other `{{...}}` stays
 * as written. The result always ends with the rule that the assistant is an AI.
 */
export function renderSystemPrompt(template: string, variables: { brandName: string; language: string }): string {
  const values: Record<string, string> = { brand_name: variables.brandName, language: languageLabel(variables.language) };
  // A replacer function: a string would interpret `$&` and `$1` inside the values.
  const filled = template.replace(/\{\{(brand_name|language)\}\}/g, (_, name: string) => values[name] ?? "");
  return `${filled.trimEnd()}\n\n${ASSISTANT_RULES}`;
}
