import { BlockList, isIP } from "node:net";

import { z } from "zod";

import { isPublicHttpsUrl, validateImage, type ImageType } from "@/platform/validation";

export const DEFAULT_PANEL_NAME = "BubbleChat";
export const DEFAULT_SOURCE_URL = "https://github.com/jorgehn98/bubblechat";

export const MAX_INTERNAL_HOSTS = 32;

// An underscore inside a label is a Compose service name such as `n8n_app`; URL parsers keep it.
const label = "[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?";
const hostname = new RegExp(`^(?=.{1,253}$)${label}(?:\\.${label})*$`);
// A last label of digits or hex reads as IPv4 to URL parsers: 2130706433, 0x7f000001, 10.1.
const numericLastLabel = /(?:^|\.)(?:\d+|0x[0-9a-f]*)$/;

/**
 * The canonical form of a host name or IP address, or null if it is not one.
 * Host names and IPv4 must already be canonical (lowercase, no trailing dot,
 * dotted-quad IPv4): forms that a URL parser rewrites, such as 2130706433 or
 * 0x7f000001 for 127.0.0.1, would let a host slip past a comparison against
 * this list. IPv6 is stored compressed and without brackets (fd00:0::1 becomes fd00::1).
 * Single-label names (a compose service such as `n8n` or `n8n_app`) count.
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


const hostSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value, context) => {
    const host = canonicalHost(value);
    if (host === null) context.addIssue({ code: "custom", message: "invalid" });
    else if (isForbiddenInternalHost(host)) context.addIssue({ code: "custom", message: "reserved" });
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

/** Checks a logo upload: allowed type, size, and that the bytes are what the declared type says. */
export function validateLogo(logo: { bytes: Uint8Array; type: string }): { bytes: Uint8Array; type: ImageType } {
  return validateImage(logo, "logo");
}
