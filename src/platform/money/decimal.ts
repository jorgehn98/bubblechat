// Exact decimal arithmetic on text. An amount is decimal text ("-12.30"), parsed into a BigInt scaled
// by 10^12, so no amount ever passes through a binary float. Rounding is commercial: half away from zero.

/** The most decimals an amount can carry. */
export const MAX_DECIMALS = 12;

/** The most digits an amount can have before the decimal point. */
export const MAX_INTEGER_DIGITS = 30;

/** Malformed text, too many decimals, an amount too large, a bad scale or a division by zero. */
export class DecimalError extends RangeError {
  override readonly name = "DecimalError";
}

const ONE = 10n ** BigInt(MAX_DECIMALS);
const LIMIT = 10n ** BigInt(MAX_INTEGER_DIGITS + MAX_DECIMALS);

// Leading zeros are accepted and normalised; \d is ASCII-only without the `u` flag.
const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;

// The longest text that can be an amount: a sign, 30 integer digits, the point and 12 decimals are 44 characters,
// so 64 leaves room for leading zeros. Anything longer is refused before it reaches the regex or BigInt, which
// would otherwise spend memory and time on text such as "0".repeat(5_000_000) + "1".
const MAX_TEXT_LENGTH = 64;

function checkDecimals(decimals: number, what: string): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    throw new DecimalError(`${what} must be an integer from 0 to ${MAX_DECIMALS}`);
  }
}

function parse(text: string, maxDecimals: number): bigint {
  if (text.length > MAX_TEXT_LENGTH) throw new DecimalError("not a decimal amount");
  const match = DECIMAL.exec(text);
  if (!match) throw new DecimalError("not a decimal amount");
  const [, sign = "", integer = "", fraction = ""] = match;
  if (fraction.length > maxDecimals) throw new DecimalError(`more than ${maxDecimals} decimals`);
  if (integer.replace(/^0+/, "").length > MAX_INTEGER_DIGITS) throw new DecimalError("amount too large");
  const scaled = BigInt(integer + fraction.padEnd(MAX_DECIMALS, "0"));
  return sign ? -scaled : scaled;
}

/**
 * Whether `text` is a decimal amount with at most `maxDecimals` decimals (default 12). Never throws.
 * `maxDecimals` counts the decimals as written: "12.300" has 3, even though it is worth 12.3.
 * It answers a plain boolean, not a type guard: a guard would narrow a `string` to `never` when it is false.
 */
export function isDecimal(text: unknown, options: { maxDecimals?: number } = {}): boolean {
  const maxDecimals = options.maxDecimals ?? MAX_DECIMALS;
  if (typeof text !== "string" || !Number.isInteger(maxDecimals) || maxDecimals < 0 || maxDecimals > MAX_DECIMALS) return false;
  try {
    parse(text, maxDecimals);
    return true;
  } catch {
    return false;
  }
}

function checked(value: bigint): bigint {
  if (value >= LIMIT || value <= -LIMIT) throw new DecimalError("amount too large");
  return value;
}

/** `numerator / denominator` rounded half away from zero. */
function divideRounded(numerator: bigint, denominator: bigint): bigint {
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  const twiceRemainder = 2n * (remainder < 0n ? -remainder : remainder);
  if (twiceRemainder < (denominator < 0n ? -denominator : denominator)) return quotient;
  return (numerator < 0n) === (denominator < 0n) ? quotient + 1n : quotient - 1n;
}

/** `value` scaled by 10^12, written with exactly `decimals` decimals; a zero never carries a sign. */
function fixed(value: bigint, decimals: number): string {
  const digits = (value < 0n ? -value : value).toString().padStart(decimals + 1, "0");
  const integer = digits.slice(0, digits.length - decimals);
  const text = decimals === 0 ? integer : `${integer}.${digits.slice(digits.length - decimals)}`;
  return value < 0n ? `-${text}` : text;
}

/** Canonical text: no trailing fractional zeros, no trailing point, "0" for zero. */
function normalized(value: bigint): string {
  const text = fixed(checked(value), MAX_DECIMALS);
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

export function add(a: string, b: string): string {
  return normalized(parse(a, MAX_DECIMALS) + parse(b, MAX_DECIMALS));
}

export function sub(a: string, b: string): string {
  return normalized(parse(a, MAX_DECIMALS) - parse(b, MAX_DECIMALS));
}

/** The exact product, rounded to 12 decimals. */
export function mul(a: string, b: string): string {
  return normalized(divideRounded(parse(a, MAX_DECIMALS) * parse(b, MAX_DECIMALS), ONE));
}

/** `a / b` rounded to `scale` decimals (0 to 12), in canonical form. Throws when `b` is zero. */
export function div(a: string, b: string, scale: number): string {
  checkDecimals(scale, "scale");
  const divisor = parse(b, MAX_DECIMALS);
  if (divisor === 0n) throw new DecimalError("division by zero");
  const quotient = divideRounded(parse(a, MAX_DECIMALS) * 10n ** BigInt(scale), divisor);
  return normalized(quotient * 10n ** BigInt(MAX_DECIMALS - scale));
}

/** `a` rounded to exactly `decimals` decimals (0 to 12): "12.30", "0.00", "-0.01". */
export function round(a: string, decimals: number): string {
  checkDecimals(decimals, "decimals");
  const rounded = divideRounded(parse(a, MAX_DECIMALS), 10n ** BigInt(MAX_DECIMALS - decimals));
  // Rounding up can carry into a 31st integer digit: 999…9.999 rounded to 2 decimals.
  checked(rounded * 10n ** BigInt(MAX_DECIMALS - decimals));
  return fixed(rounded, decimals);
}

/** The sum of `values`, "0" when there are none. */
export function sum(values: readonly string[]): string {
  let total = 0n;
  for (const value of values) total = checked(total + parse(value, MAX_DECIMALS));
  return normalized(total);
}

export function compare(a: string, b: string): -1 | 0 | 1 {
  const left = parse(a, MAX_DECIMALS);
  const right = parse(b, MAX_DECIMALS);
  return left < right ? -1 : left > right ? 1 : 0;
}
