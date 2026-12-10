/** Webhook names: what the model calls the tool. */
export const NAME_PATTERN = /^[a-z][a-z0-9_]{0,47}$/;
/** Input property and context field names. */
export const PROPERTY_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/** An MCP server's prefix: what the model's tool names start with. No underscore, so a prefix is the part before the first one. */
export const PREFIX_PATTERN = /^[a-z][a-z0-9]{0,11}$/;

/** The built-in tools of `agent`: a webhook may not take their names. `tools` cannot import `agent`, so the list lives here. */
export const RESERVED_NAMES: readonly string[] = ["search_knowledge", "search_catalogue", "get_catalogue_item", "begin_contact", "save_contact"];

/** What the editors may offer: the very constants the core enforces, so they cannot drift. */
export const TOOL_LIMITS = {
  /** A tool name must match this. */
  namePattern: NAME_PATTERN,
  reservedNames: RESERVED_NAMES,
  descriptionMax: 2000,
  urlMax: 2048,
  /** Enabled tools per bot, whatever their kind. */
  maxActive: 20,
  timeoutMs: { min: 1000, max: 20_000, default: 10_000 },
  maxContextFields: 4,
  /** Input schema: properties, characters of the JSON text, and of a property's description. */
  maxProperties: 20,
  maxSchemaChars: 32_000,
  propertyDescriptionMax: 500,
  maxEnumValues: 50,
  /** A string property's `maxLength`: the default when absent, and the most it may be. */
  defaultMaxLength: 500,
  maxMaxLength: 2000,
  /** Bytes of the response a call reads. */
  maxResponseBytes: 64 * 1024,
  /** Bytes of a test's preview. */
  previewBytes: 4096,
  /** An MCP server's prefix must match this. */
  prefixPattern: PREFIX_PATTERN,
  /** MCP servers per bot. */
  maxServers: 5,
  /** Cached tools per server, and bytes of the whole listing. */
  maxMcpTools: 100,
  maxListingBytes: 256 * 1024,
  /** An MCP tool's input schema (JSON text bytes and nesting) and the input of one call. */
  maxMcpSchemaBytes: 16 * 1024,
  maxMcpSchemaDepth: 6,
  maxMcpInputBytes: 16 * 1024,
  /** The model-facing name of an MCP tool. */
  maxExposedNameChars: 64,
} as const;

/**
 * The deadline of a call made for the model when the caller gives none: the largest a timer takes, which is no limit in
 * practice. The admin's own actions (a test, refreshing the tool list) keep the tool's `timeoutMs`.
 */
export const NO_TIMEOUT_MS = 2_147_483_647;

/** A call slower than this is worth an event even when it works. */
export const SLOW_CALL_MS = 5000;
