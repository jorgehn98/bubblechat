// Violation: exporting a name that was imported is re-exporting it. open is not restricted.
import { open, payout } from "@/cores/vault";

export { payout as pay, open };
