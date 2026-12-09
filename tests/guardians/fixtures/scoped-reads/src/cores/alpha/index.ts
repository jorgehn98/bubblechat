import type { AdminScope, Scope } from "@/platform/domain/scope";

// Registered or exempt in the test: not reported.
export function registered(_scope: Scope): void {}
export function exempt(_scope: Scope): void {}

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
// Not reported: a Scope nested in an object is not followed (the guardian reads parameters, not their members).
export function wrapped(_input: { scope: Scope }): void {}
