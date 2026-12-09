import type { AdminScope, Scope } from "@/platform/domain/scope";

// Registered or exempt in the test: not reported.
export function registered(_scope: Scope): void {}
export function exempt(_scope: Scope): void {}
// Registered with data to return: not an exemption, so not checked for it.
export function registeredData(_scope: Scope): string {
  return "";
}

// Violation: takes a Scope and is neither registered nor exempt.
export function unregistered(_scope: Scope, _id: string): void {}
// Violation: a narrowed Scope is still a Scope.
export function adminOnly(_scope: AdminScope): void {}
// Violation: an optional Scope can carry one.
export function optional(_scope: Scope | undefined): void {}
// Violation: arrow functions count.
export const arrow = (_scope: Scope): void => {};
// Violation: the name is the one exported, not the one declared.
export { inner as viaAlias } from "./more";

// Not reported: no parameter accepts a Scope. An `unknown` or `any` parameter says nothing about scopes.
export function noScope(_id: string): void {}
export function unknownArg(_value: unknown): void {}
// oxlint-disable-next-line typescript/no-explicit-any
export function anyArg(_value: any): void {}
// Not reported: an object without a Scope property.
export function plainObject(_input: { name: string }): void {}
// Violation: a Scope as a direct property of a parameter.
export function wrapped(_input: { scope: Scope }): void {}
// Violation: also when the parameter may be missing.
export function wrappedOptional(_input?: { scope?: Scope }): void {}
// Not reported: a Scope two levels down is not followed.
export function deep(_input: { nested: { scope: Scope } }): void {}

// Exempt in the test. Returning nothing, or only ids, is allowed.
export async function exemptIds(_scope: Scope): Promise<{ id: string; botId: string }> {
  return { id: "a", botId: "b" };
}
export async function exemptMaybe(_scope: Scope): Promise<{ id: string } | null> {
  return null;
}
// Violation: an exempt channel that returns data, whatever its shape.
export async function exemptObject(_scope: Scope): Promise<{ id: string; email: string }> {
  return { id: "a", email: "a@example.test" };
}
export function exemptString(_scope: Scope): string {
  return "";
}
export async function exemptList(_scope: Scope): Promise<{ id: string }[]> {
  return [];
}
export async function exemptIdCount(_scope: Scope): Promise<{ id: number; total: number }> {
  return { id: 1, total: 1 };
}
