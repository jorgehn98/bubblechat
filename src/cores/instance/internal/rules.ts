import { BlockList, isIP } from "node:net";

import { z } from "zod";

import { InvalidInputError } from "@/platform/domain";

export const DEFAULT_PANEL_NAME = "BubbleChat";
export const DEFAULT_SOURCE_URL = "https://github.com/jorgehn98/bubblechat";

export const MAX_INTERNAL_HOSTS = 32;
export const MAX_LOGO_BYTES = 256 * 1024;

export const logoTypes = ["image/png", "image/jpeg", "image/webp"] as const;
export type LogoType = (typeof logoTypes)[number];

const label = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const hostname = new RegExp(`^(?=.{1,253}$)${label}(?:\\.${label})*$`);
// A last label of digits or hex reads as IPv4 to URL parsers: 2130706433, 0x7f000001, 10.1.
const numericLastLabel = /(?:^|\.)(?:\d+|0x[0-9a-f]*)$/;

/**
 * The canonical form of a host name or IP address, or null if it is not one.
 * Host names and IPv4 must already be canonical (lowercase, no trailing dot,
 * dotted-quad IPv4): forms that a URL parser rewrites, such as 2130706433 or
 * 0x7f000001 for 127.0.0.1, would let a host slip past a comparison against
 * this list. IPv6 is stored compressed and without brackets (fd00:0::1 becomes fd00::1).
 * Single-label names (a compose service such as `n8n`) count.
 */
export function canonicalHost(value: string): string | null {
  if (isIP(value) === 6) return URL.parse(`http://[${value}]`)?.hostname.slice(1, -1) ?? null;
  if (isIP(value) === 0 && (!hostname.test(value) || numericLastLabel.test(value))) return null;
  return URL.parse(`http://${value}`)?.hostname === value ? value : null;
}

// Never a legitimate internal service, and listing one would exempt exactly the
// targets SSRF protection exists for: the unspecified addresses (which reach this
// machine) and the cloud metadata services. A BlockList IPv4 rule also matches the
// IPv4-mapped IPv6 form (::ffff:a9fe:a9fe for 169.254.169.254).
const forbiddenAddresses = new BlockList();
forbiddenAddresses.addAddress("0.0.0.0", "ipv4");
forbiddenAddresses.addSubnet("169.254.0.0", 16, "ipv4");
forbiddenAddresses.addAddress("::", "ipv6");
const forbiddenNames = new Set(["metadata.google.internal"]);

/** Whether a canonical host may never be an internal host. */
export function isForbiddenInternalHost(host: string): boolean {
  const family = isIP(host);
  if (family === 0) return forbiddenNames.has(host);
  return forbiddenAddresses.check(host, family === 6 ? "ipv6" : "ipv4");
}

/**
 * The source link is shown publicly on /source (AGPL), so only https is
 * accepted, without credentials in it.
 */
function isPublicHttpsUrl(value: string): boolean {
  const url = URL.parse(value);
  return url !== null && url.protocol === "https:" && url.hostname !== "" && url.username === "" && url.password === "";
}

const hostSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value, context) => {
    const host = canonicalHost(value);
    if (host === null) context.addIssue({ code: "custom", message: "invalid" });
    else if (isForbiddenInternalHost(host)) context.addIssue({ code: "custom", message: "forbidden" });
    return host ?? value;
  });

/** A patch of the editable settings; null restores a field's default. */
export const settingsPatchSchema = z.strictObject({
  panelName: z.string().trim().min(1, "required").max(60, "too_long").nullable().optional(),
  accent: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^#[0-9a-f]{6}$/, "invalid")
    .nullable()
    .optional(),
  sourceUrl: z
    .string()
    .trim()
    .max(2048, "too_long")
    .refine(isPublicHttpsUrl, "invalid")
    .transform((value) => new URL(value).href)
    .nullable()
    .optional(),
  internalHosts: z
    .array(hostSchema)
    .max(MAX_INTERNAL_HOSTS, "too_many")
    .transform((hosts) => [...new Set(hosts)])
    .nullable()
    // null restores the default, the empty list: normalised here so it compares equal to it.
    .transform((hosts) => hosts ?? [])
    .optional(),
});

export type SettingsPatch = z.input<typeof settingsPatchSchema>;

/** The image type its first bytes declare, or null for anything else (SVG included). */
export function sniffImageType(bytes: Uint8Array): LogoType | null {
  const starts = (signature: number[], offset = 0) => signature.every((byte, i) => bytes[offset + i] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  // RIFF....WEBP
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

/** Checks a logo upload: allowed type, size, and that the bytes are what the declared type says. */
export function validateLogo(logo: { bytes: Uint8Array; type: string }): { bytes: Uint8Array; type: LogoType } {
  if (!(logo.bytes instanceof Uint8Array) || logo.bytes.length === 0) throw new InvalidInputError({ logo: "required" });
  if (!(logoTypes as readonly string[]).includes(logo.type)) throw new InvalidInputError({ logo: "unsupported_type" });
  if (logo.bytes.length > MAX_LOGO_BYTES) throw new InvalidInputError({ logo: "too_large" });
  if (sniffImageType(logo.bytes) !== logo.type) throw new InvalidInputError({ logo: "type_mismatch" });
  return { bytes: logo.bytes, type: logo.type as LogoType };
}
