export {
  appearanceImage,
  appearancesOfBots,
  authorizeOrigin,
  brandFor,
  contactNotice,
  conversationPersistenceOf,
  createAppearance,
  embedSnippet,
  getAppearance,
  getDefaultBranding,
  listAppearances,
  publicConfig,
  setAppearanceImage,
  setDefaultBranding,
  statusMessages,
  updateAppearance,
  type Appearance,
  type AppearanceSummary,
  type AppearancesOfBotsInput,
  type ContactNotice,
  type ListAppearancesInput,
  type PoweredBy,
  type StatusMessages,
} from "./appearances";
export { SHARED_HOSTING_SUFFIXES } from "./internal/domains";
export { widgetDefaultsFor } from "./internal/public-config";
export type { AppearancePublicConfig, ImageKind, PoweredByMode } from "./internal/public-config";
export type { AppearancePatch, CreateAppearanceInput, DefaultBrandingInput } from "./internal/rules";
export { initialTexts as defaultTexts } from "./internal/texts";
export type { AppearanceTexts, Language, LangTexts, TextsPatch } from "./internal/texts";
