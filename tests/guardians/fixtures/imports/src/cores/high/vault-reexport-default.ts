// Violation: `export default` of an imported name passes the channel on.
import { payout } from "@/cores/vault";

export default payout;
