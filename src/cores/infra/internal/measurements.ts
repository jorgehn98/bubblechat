/**
 * What the sync asks Railway for, and the unit each is priced in (INF-D3): `CPU_USAGE` in vCPU-minutes,
 * `MEMORY_USAGE_GB`, `DISK_USAGE_GB` and `BACKUP_USAGE_GB` in GB-minutes, `NETWORK_TX_GB` in GB.
 */
export const MEASUREMENTS = ["CPU_USAGE", "MEMORY_USAGE_GB", "NETWORK_TX_GB", "DISK_USAGE_GB", "BACKUP_USAGE_GB"] as const;

export type Measurement = (typeof MEASUREMENTS)[number];

export const isMeasurement = (value: string): value is Measurement => (MEASUREMENTS as readonly string[]).includes(value);
