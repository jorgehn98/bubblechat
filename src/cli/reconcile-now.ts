import { run } from "./commands/reconcile-now";

process.exitCode = await run(process.argv.slice(2));
