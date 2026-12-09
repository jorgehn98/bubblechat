import { currentScope } from "../_auth/access";

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const [query, result] = await Promise.all([searchParams, currentScope()]);
  return [query, result];
}
