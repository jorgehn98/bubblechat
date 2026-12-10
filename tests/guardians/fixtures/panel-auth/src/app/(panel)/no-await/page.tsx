import { requireAdmin } from "../_auth/access";

// Not awaited: the redirect it throws becomes an unhandled rejection and the page renders.
export default async function Page() {
  void requireAdmin();
  return "open";
}
