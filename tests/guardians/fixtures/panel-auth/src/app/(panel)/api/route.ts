import { requireScope } from "../_auth/access";

export async function GET(): Promise<Response> {
  return new Response("open");
}

export async function POST(): Promise<Response> {
  await requireScope();
  return new Response("checked");
}
