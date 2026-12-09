// Fine, and a known limit: a consumer that wraps the channel in its own function is trusted.
import { payout } from "@/cores/vault";

export const pay = () => payout;
