import { resetAdmin } from "@/cores/access";
import { InvalidEnvError } from "@/platform/config/env";
import { closeDb, safeErrorCode } from "@/platform/db";
import { NotFoundError } from "@/platform/domain";

// Prints the temporary password once, to the terminal only: it is never logged or stored in clear.
try {
  const password = await resetAdmin();
  process.stdout.write(`Temporary admin password: ${password}\nSign in with it; you will be asked to choose a new password.\n`);
} catch (error) {
  if (error instanceof InvalidEnvError) console.error(error.message);
  else if (error instanceof NotFoundError) console.error("There is no admin yet: start the server once and it creates the admin.");
  else console.error(`reset-admin failed: ${safeErrorCode(error)}`);
  process.exitCode = 1;
} finally {
  await closeDb();
}