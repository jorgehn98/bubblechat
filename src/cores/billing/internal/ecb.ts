import { CsvError, parseCsv } from "@/platform/csv";
import { getEnv } from "@/platform/config/env";
import { compare, isDecimal } from "@/platform/money";

import type { FxRate } from "./conversion";
import { isDay, isWeekend } from "./periods";

/** Why the ECB could not give rates: a code only, never the body or the message of the error (BIL-D9). */
export type EcbErrorCode = "timeout" | "network" | "redirect" | "too_large" | "unexpected_format" | "implausible_rate" | `http_${number}`;

export class EcbError extends Error {
  constructor(readonly code: EcbErrorCode) {
    super(code);
    this.name = "EcbError";
  }
}

export const DEFAULT_ECB_URL = "https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A";
export const ECB_TIMEOUT_MS = 15_000;
/** A week of rates is about 2 KB: 64 KB is far more than any answer should be and bounds a bad one. */
export const ECB_MAX_BYTES = 64 * 1024;

// The ECB's CDN has answered 503 to a request without a User-Agent of its own. The version is set at build time.
const userAgent = () => `BubbleChat/${process.env.BUBBLECHAT_VERSION ?? "dev"}`;

/** Reads the body as a stream, stopping as soon as it passes the cap. */
async function readCapped(response: Response, signal: AbortSignal): Promise<Uint8Array> {
  const declared = response.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && BigInt(declared) > BigInt(ECB_MAX_BYTES)) {
    await response.body?.cancel().catch(() => undefined);
    throw new EcbError("too_large");
  }
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > ECB_MAX_BYTES) throw new EcbError("too_large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

const isTimeout = (error: unknown) => error instanceof Error && error.name === "TimeoutError";

/** The ECB's USD per EUR has stayed far inside this since the euro began: outside it, the answer is not a rate. */
export const RATE_BOUNDS = { min: "0.2", max: "5" } as const;

/**
 * Reads the rates in the CSV the ECB sends. The columns are found by name (their order is not part of the
 * contract), and the four it needs must be there: `TIME_PERIOD`, `OBS_VALUE`, `CURRENCY` (USD) and
 * `CURRENCY_DENOM` (EUR). A quoted field may hold commas. An empty value is a day without a rate and is skipped;
 * a value that is not a positive rate with up to 4 decimals, or a Saturday or Sunday (the ECB does not publish
 * then), makes the whole answer `unexpected_format`; a rate outside `RATE_BOUNDS` makes it `implausible_rate`.
 */
export function parseEcbCsv(body: Uint8Array, range: { from: string; to: string }): FxRate[] {
  let csv;
  try {
    csv = parseCsv(body, { maxBytes: ECB_MAX_BYTES, maxRows: 2_000, maxColumns: 64, maxCellChars: 500 });
  } catch (error) {
    if (error instanceof CsvError) throw new EcbError("unexpected_format");
    throw error;
  }
  const column = (name: string) => csv.headers.indexOf(name);
  const [dayAt, valueAt, currencyAt, denominatorAt] = [column("TIME_PERIOD"), column("OBS_VALUE"), column("CURRENCY"), column("CURRENCY_DENOM")];
  if (dayAt < 0 || valueAt < 0 || currencyAt < 0 || denominatorAt < 0 || csv.issues.length > 0) throw new EcbError("unexpected_format");

  const byDay = new Map<string, string>();
  for (const { cells } of csv.rows) {
    const day = cells[dayAt] ?? "";
    const value = (cells[valueAt] ?? "").trim();
    // The pair must be USD per EUR.
    if (cells[currencyAt] !== "USD" || cells[denominatorAt] !== "EUR") throw new EcbError("unexpected_format");
    if (!isDay(day) || isWeekend(day)) throw new EcbError("unexpected_format");
    if (value === "") continue;
    if (!isDecimal(value, { maxDecimals: 4 }) || value.startsWith("-") || !/[1-9]/.test(value)) throw new EcbError("unexpected_format");
    if (compare(value, RATE_BOUNDS.min) < 0 || compare(value, RATE_BOUNDS.max) > 0) throw new EcbError("implausible_rate");
    if (day < range.from || day > range.to || byDay.has(day)) continue;
    byDay.set(day, value);
  }
  return [...byDay].map(([day, usdPerEur]) => ({ day, usdPerEur })).toSorted((a, b) => a.day.localeCompare(b.day));
}

/**
 * The ECB reference rates (USD per 1 EUR) for the days from `from` to `to`, both included, oldest first. Only the
 * days the ECB published come back. Throws `EcbError` with a code; nothing from the answer is ever put in it.
 * The options are seams for tests: the app reads `ECB_API_URL` and waits `ECB_TIMEOUT_MS`.
 */
export async function fetchEcbRates(
  range: { from: string; to: string },
  options: { baseUrl?: string; timeoutMs?: number } = {},
): Promise<FxRate[]> {
  const url = new URL(options.baseUrl ?? getEnv().ECB_API_URL ?? DEFAULT_ECB_URL);
  url.searchParams.set("startPeriod", range.from);
  url.searchParams.set("endPeriod", range.to);
  url.searchParams.set("format", "csvdata");
  const signal = AbortSignal.timeout(options.timeoutMs ?? ECB_TIMEOUT_MS);
  let body: Uint8Array;
  try {
    // "manual": a redirect is answered as it is and refused here, so it gets its own code.
    const response = await fetch(url, { headers: { "User-Agent": userAgent(), Accept: "text/csv" }, redirect: "manual", signal });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => undefined);
      throw new EcbError("redirect");
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new EcbError(`http_${response.status}`);
    }
    body = await readCapped(response, signal);
  } catch (error) {
    if (error instanceof EcbError) throw error;
    throw new EcbError(isTimeout(error) || signal.aborted ? "timeout" : "network");
  }
  return parseEcbCsv(body, range);
}
