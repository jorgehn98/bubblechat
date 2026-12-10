import { breakdown } from "@/cores/billing";
import { safeErrorCode } from "@/platform/db";
import type { AdminScope } from "@/platform/domain";

import { addMonths, utcDay } from "../../_billing/format";

/** The month before while some client has it open: a change of price here reaches it (BIL-D5). Null if it cannot be read. */
export async function unclosedMonth(scope: AdminScope): Promise<string | null> {
  const month = addMonths(utcDay(), -1);
  try {
    const { clients } = await breakdown(scope, { month });
    return clients.some((client) => client.status === "provisional") ? month : null;
  } catch (error) {
    console.error(`Reading whether last month is closed failed: ${safeErrorCode(error)}`);
    return null;
  }
}
