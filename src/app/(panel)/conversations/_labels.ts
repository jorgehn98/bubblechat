/**
 * How a bot or an appearance is named in the conversations screens. Until the `bots`
 * and `appearances` cores land (T04b), the id is all the panel knows: after T04b these
 * read the names from them, and this file is the only one that changes.
 */
export const botLabel = (botId: string): string => botId;

export const appearanceLabel = (appearanceId: string): string => appearanceId;
