import { parseArgs, type ParseArgsOptionsConfig } from "node:util";

import { sql } from "drizzle-orm";

import { getEnv, InvalidEnvError } from "@/platform/config/env";
import { closeDb, getDb, safeErrorCode } from "@/platform/db";
import { InvalidInputError } from "@/platform/domain";
import { stopWorker } from "@/platform/jobs";

/**
 * The frame of every operation command run inside the container. Exit codes: 0 all went well, 1 some step
 * failed, 2 the command could not start (arguments, configuration, database or its `start`). Output is English, counts,
 * ids and codes only: never personal data, secrets, URLs or error messages.
 */

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_NOT_STARTED = 2;

/** A line of a command's report, on stdout. Failures go to stderr with `console.error`. */
export function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

type Values<O extends ParseArgsOptionsConfig> = ReturnType<typeof parseArgs<{ options: O }>>["values"];

export interface CommandSpec<O extends ParseArgsOptionsConfig, A> {
  name: string;
  /** The line shown when the arguments are refused. */
  usage: string;
  /** `parseArgs` options, in strict mode: an unknown option or a positional argument is refused. */
  options: O;
  /** Checks the values before anything connects; throw InvalidInputError to refuse them. */
  prepare(values: Values<O>): A;
  /**
   * What else must be up before the work, once the database is reachable: the job queue in send-only mode
   * (`startSender`), which is stopped afterwards. Whatever it throws exits with 2.
   */
  start?(args: A): Promise<void>;
  /** Does the work and says whether every step went well. Whatever it throws exits with 1. */
  execute(args: A): Promise<boolean>;
}

/** Turns a command into `run(argv)`, which resolves to its exit code and leaves no connection open. */
export function defineCommand<const O extends ParseArgsOptionsConfig, A>({ name, usage, options, prepare, start, execute }: CommandSpec<O, A>) {
  return async function run(argv: string[]): Promise<number> {
    let args: A;
    try {
      args = prepare(parseArgs({ args: argv, options, strict: true, allowPositionals: false }).values as Values<O>);
    } catch (error) {
      // The fields and rules of a refused value, never the value: parseArgs messages quote what was typed.
      const reason = error instanceof InvalidInputError ? ` (${Object.entries(error.fields).map(([field, rule]) => `${field}: ${rule}`).join(", ")})` : "";
      console.error(`${name}: invalid arguments${reason}\nUsage: ${usage}`);
      return EXIT_NOT_STARTED;
    }
    try {
      try {
        getEnv();
        await getDb().execute(sql`select 1`);
        await start?.(args);
      } catch (error) {
        console.error(error instanceof InvalidEnvError ? error.message : `${name} could not start: ${safeErrorCode(error)}`);
        return EXIT_NOT_STARTED;
      }
      try {
        return (await execute(args)) ? EXIT_OK : EXIT_FAILED;
      } catch (error) {
        console.error(`${name} failed: ${safeErrorCode(error)}`);
        return EXIT_FAILED;
      }
    } finally {
      // The exit code is already decided: a teardown that fails is logged and neither changes it nor stops the next.
      for (const close of [stopWorker, closeDb]) {
        try {
          await close();
        } catch (error) {
          console.error(`${name} teardown failed: ${safeErrorCode(error)}`);
        }
      }
    }
  };
}
