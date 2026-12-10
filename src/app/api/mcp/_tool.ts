import { z } from "zod";

/** What the tool modules share: how a tool is registered and the input fields several take. */

/** Registers one read-only tool: its call is audited, its result serialized and its failure reduced to a code. */
export type Register = <S extends z.ZodObject>(name: string, description: string, input: S, run: (args: z.output<S>) => Promise<object>) => void;

export const id = z.guid();

export const pageInput = {
  limit: z.int().min(1).max(50).default(20),
  cursor: z.string().max(512).optional().describe("nextCursor of the previous page, with the same filters"),
};

/** An ISO 8601 date (a UTC day) or datetime with an offset, in the years `conversations` accepts: Postgres refuses some outside them. */
export const instant = z.union([z.iso.date(), z.iso.datetime({ offset: true })]).refine((value) => {
  const year = Number(value.slice(0, 4));
  return year >= 1970 && year <= 2999;
}, "Year out of range (1970 to 2999)");

export const month = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .optional()
  .describe("UTC month, YYYY-MM; the current one by default");

/** The first day of the month, as the cores take it. */
export const monthStart = (value: string | undefined) => `${value ?? new Date().toISOString().slice(0, 7)}-01`;
