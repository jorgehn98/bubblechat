export type Scope = { kind: "admin"; userId: string } | { kind: "client"; userId: string; clientId: string };
export type AdminScope = Extract<Scope, { kind: "admin" }>;
