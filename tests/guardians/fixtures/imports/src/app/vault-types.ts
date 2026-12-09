// Fine: types are not channels.
import type { payout } from "@/cores/vault";
import { open, type ledger } from "@/cores/vault";

export type Ledger = typeof ledger;
export const types = [open] as unknown as typeof payout;
