/**
 * What the sync asks Railway for, and the unit each is priced in (INF-D3): `CPU_USAGE` in vCPU-minutes,
 * `MEMORY_USAGE_GB`, `DISK_USAGE_GB` and `BACKUP_USAGE_GB` in GB-minutes, `NETWORK_TX_GB` in GB.
 */
export const MEASUREMENTS = ["CPU_USAGE", "MEMORY_USAGE_GB", "NETWORK_TX_GB", "DISK_USAGE_GB", "BACKUP_USAGE_GB"] as const;

export type Measurement = (typeof MEASUREMENTS)[number];

export const isMeasurement = (value: string): value is Measurement => (MEASUREMENTS as readonly string[]).includes(value);

/** The most a day's quantity of one measurement may be: a column of 20 digits holds 1e12, and nothing real comes near 1e11. */
export const MAX_QUANTITY = 1e11;

const NAME = /^[A-Z][A-Z0-9_]{0,63}$/;

/** What an unknown measurement is told apart by: its own name if it has the shape of one, else this one key for all the odd ones. */
export const OTHER_MEASUREMENT = "(other)";

export const unknownKey = (measurement: unknown): string => (typeof measurement === "string" && NAME.test(measurement) ? measurement : OTHER_MEASUREMENT);
