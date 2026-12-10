import { currentScope } from "../_auth/access";

// currentScope does not enforce anything: not a check outside its short list.
export default async function Page() {
  const result = await currentScope();
  return result;
}
