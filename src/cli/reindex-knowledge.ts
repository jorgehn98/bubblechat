import { run } from "./commands/reindex-knowledge";

process.exitCode = await run(process.argv.slice(2));
