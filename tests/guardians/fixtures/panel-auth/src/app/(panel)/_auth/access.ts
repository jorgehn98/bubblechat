export async function requireScope(): Promise<string> {
  return "scope";
}

export async function requireAdmin(): Promise<string> {
  return "admin";
}

export async function currentScope(): Promise<string> {
  return "result";
}
