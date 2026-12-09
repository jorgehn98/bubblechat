import type { AdminScope } from "@/platform/domain";

// The only place the panel asks for a reconciliation with OpenRouter.

// T53: replace the body with `models.reconcileNow(scope, input)`. Until then nothing is queued, and the screen says so.
export async function reconcileNow(_scope: AdminScope, _input: { clientId: string }): Promise<{ queued: boolean }> {
  return { queued: false };
}
