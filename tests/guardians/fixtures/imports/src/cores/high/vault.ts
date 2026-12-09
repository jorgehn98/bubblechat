// Fine: high is a consumer of payout and ledger, by name and as a namespace.
import { ledger, payout } from "@/cores/vault";
import * as vault from "@/cores/vault";

export const fromHigh = [ledger, payout, vault];
