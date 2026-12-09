import { run } from "./commands/purge-now";

process.exitCode = await run(process.argv.slice(2));
