import { z } from "zod";

import { isPublicHttpsUrl, parseHexColor } from "@/platform/validation";

import { domainsSchema } from "./domains";
import { textsPatchSchema } from "./texts";

export const DEFAULT_POWERED_BY_NAME = "BubbleChat";
export const DEFAULT_POWERED_BY_URL = "https://github.com/jorgehn98/bubblechat";

const nameSchema = z.string().trim().min(1, "required").max(80, "too_long");
const accentSchema = z
  .string()
  .refine((value) => parseHexColor(value) !== null, "invalid")
  .transform((value) => parseHexColor(value) ?? value);
const urlSchema = z
  .string()
  .trim()
  .max(2048, "too_long")
  .refine(isPublicHttpsUrl, "invalid")
  .transform((value) => new URL(value).href);
const brandNameSchema = z.string().trim().min(1, "required").max(60, "too_long");

/** `override` needs a name and a link; the other modes keep neither. */
const poweredBySchema = z
  .strictObject({
    mode: z.enum(["inherit", "override", "hide"]),
    name: brandNameSchema.nullish(),
    url: urlSchema.nullish(),
  })
  .transform((value, context) => {
    if (value.mode !== "override") return { mode: value.mode, name: null, url: null };
    if (!value.name) context.addIssue({ code: "custom", message: "required", path: ["name"] });
    if (!value.url) context.addIssue({ code: "custom", message: "required", path: ["url"] });
    return { mode: value.mode, name: value.name ?? null, url: value.url ?? null };
  });

const theme = z.enum(["light", "dark", "auto"]);
const position = z.enum(["left", "right"]);
const radius = z.enum(["sm", "md", "lg"]);

/** The proactive bubble: off by default, shown after a delay or after visitor inactivity. */
export const proactiveSchema = z.strictObject({
  enabled: z.boolean(),
  trigger: z.enum(["after_delay", "idle"]),
  delaySeconds: z.number().int("invalid").min(0, "invalid").max(300, "invalid"),
});
export type ProactiveConfig = z.output<typeof proactiveSchema>;

export const DEFAULT_PROACTIVE: ProactiveConfig = { enabled: false, trigger: "after_delay", delaySeconds: 10 };

export const createAppearanceSchema = z.strictObject({
  name: nameSchema,
  domains: domainsSchema,
  accent: accentSchema,
  theme,
  position,
  // lg is the widget's own default radius (--w-radius).
  radius: radius.default("lg"),
  conversationPersistence: z.boolean().default(false),
  poweredBy: poweredBySchema.default({ mode: "inherit", name: null, url: null }),
  proactive: proactiveSchema.default(DEFAULT_PROACTIVE),
  /** Laid over the default texts, as in an update: what it leaves out keeps the default. */
  texts: textsPatchSchema.optional(),
});

/** The fields only the admin may change. */
export const styleKeys = ["name", "domains", "accent", "theme", "position", "radius", "conversationPersistence", "poweredBy", "proactive"] as const;

/** Absent keys keep the stored value; a client user may send `texts` and nothing else. */
export const appearancePatchSchema = z.strictObject({
  name: nameSchema.optional(),
  domains: domainsSchema.optional(),
  accent: accentSchema.optional(),
  theme: theme.optional(),
  position: position.optional(),
  radius: radius.optional(),
  conversationPersistence: z.boolean().optional(),
  poweredBy: poweredBySchema.optional(),
  proactive: proactiveSchema.optional(),
  texts: textsPatchSchema.optional(),
});

export type CreateAppearanceInput = z.input<typeof createAppearanceSchema>;
export type AppearancePatch = z.input<typeof appearancePatchSchema>;

/**
 * The default Powered by is a pair: a name and its link, or both null to restore BubbleChat's own.
 * One without the other would show a name that links somewhere unrelated, so it is refused.
 */
export const defaultBrandingSchema = z
  .strictObject({ name: brandNameSchema.nullable(), url: urlSchema.nullable() })
  .transform((value, context) => {
    if (value.name === null && value.url !== null) context.addIssue({ code: "custom", message: "required", path: ["name"] });
    if (value.url === null && value.name !== null) context.addIssue({ code: "custom", message: "required", path: ["url"] });
    return value;
  });

export type DefaultBrandingInput = z.input<typeof defaultBrandingSchema>;
