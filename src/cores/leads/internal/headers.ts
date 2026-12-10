/**
 * The AAD ties a ciphertext to its bot and header. The name is lowercased because header names are
 * case-insensitive: renaming `X-Token` to `x-token` keeps the stored secret readable (LED-D5).
 */
export const headerAad = (botId: string) => (name: string) => `led_forms:${botId}:header:${name.toLowerCase()}`;
