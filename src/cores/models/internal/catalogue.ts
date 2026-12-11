/** OpenRouter's public list of models, where an admin looks up the id to type in a bot. Only this core names the host (guardian 6). */
export const MODELS_CATALOGUE_URL = "https://openrouter.ai/models";

/**
 * OpenRouter's page of the providers of a model, where an admin copies a provider slug for a bot (MDL-D27). The `~` alias
 * and the `:variant` suffixes are not part of the page's path.
 */
export const providersPageUrl = (model: string): string => `https://openrouter.ai/${model.replace(/^~/, "").replace(/:.*$/, "")}#providers`;
