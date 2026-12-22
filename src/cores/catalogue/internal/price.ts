/**
 * Number tokens as a shop writes them: "1.234,56", "1\u00a0234,5", "12,5", "1'250", "12". A plain space never groups
 * thousands: in «Pack 2 120,00 €» it separates two numbers, while a spreadsheet or a shop that groups with a space
 * writes a no-break one (U+00A0 or U+202F). A group of thousands has exactly three digits: "34.000000" is a decimal column
 * written out whole. An amount may lack its zero (".50") only at the start of the text or, with one or two digits,
 * right after a currency sign: elsewhere the separator ends an abbreviation («S/.12.50», «$.1500»).
 */
const NUMBER = /\d{1,3}(?:[.,\u00a0\u202f']\d{3})+(?!\d)(?:[.,]\d+)?|\d+(?:[.,]\d+)?|(?:(?<=^\s*)[.,]\d+|(?<=[€$£]\s*)[.,]\d{1,2})(?![.,]?\d)/gu;
const CURRENCY = /€|\$|£|\b(?:eur|euros?|usd|gbp)\b/iu;
const GROUPING = /[\u00a0\u202f']/gu;

/** One number token as a value: the last of two different separators is the decimal one, and a lone separator before exactly three digits groups thousands. */
function amountOf(token: string): number {
  const plain = token.replace(GROUPING, "");
  const dot = plain.lastIndexOf(".");
  const comma = plain.lastIndexOf(",");
  let normalised: string;
  if (dot >= 0 && comma >= 0) {
    const decimal = dot > comma ? "." : ",";
    const grouping = decimal === "." ? "," : ".";
    normalised = plain.replaceAll(grouping, "").replace(decimal, ".");
  } else if (dot >= 0 || comma >= 0) {
    const separator = dot >= 0 ? "." : ",";
    const parts = plain.split(separator);
    const thousands = parts.length > 2 || (parts[1]?.length === 3 && parts[0] !== "0" && parts[0] !== "");
    normalised = thousands ? parts.join("") : parts.join(".");
  } else {
    normalised = plain;
  }
  return Number(normalised);
}

/**
 * The price a cell holds, or null when it holds none («Consultar», empty). Tolerant of how shops type prices:
 * «12,50 €», «12.50», «12.500000», «1.234,56 € IVA incl.», «PVP 12,50€», «€12.50», «12.50 EUR». When the text has several numbers
 * («IVA 21 %: 12,50 €») the first one next to a currency sign or code is the price, else the first one: so a range
 * («10-20 €», «desde 10 € hasta 20 €») reads as its lower bound, and «antes 20 € ahora 15 €» as 20 (a column with
 * only the price to pay is what filters well). A lone
 * separator before exactly three digits groups thousands («1.234» is 1234, «0,500» is 0.5), which is how shops write
 * them; a price with three decimals is read wrong, and it is rare.
 */
export function parsePrice(text: string): number | null {
  const tokens = [...text.matchAll(NUMBER)];
  if (tokens.length === 0) return null;
  const nearCurrency = tokens.find((token) => {
    const start = token.index;
    const end = start + token[0].length;
    return CURRENCY.test(text.slice(Math.max(0, start - 4), start)) || CURRENCY.test(text.slice(end, end + 5));
  });
  const amount = amountOf((nearCurrency ?? tokens[0])?.[0] ?? "");
  return Number.isFinite(amount) ? amount : null;
}