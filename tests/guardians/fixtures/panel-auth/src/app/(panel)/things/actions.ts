"use server";

import { archiveClient } from "@/cores/clients";

import { requireAdmin } from "../_auth/access";

export async function checkedAction(id: string): Promise<void> {
  const scope = await requireAdmin();
  await archiveClient(scope, id);
}

export async function lateAction(id: string): Promise<void> {
  const before = await fetch(`/clients/${id}`);
  await requireAdmin();
  await before.text();
}

export const arrowAction = async (id: string): Promise<void> => {
  await archiveClient("anyone", id);
};

async function hidden(): Promise<void> {}

export { hidden };
