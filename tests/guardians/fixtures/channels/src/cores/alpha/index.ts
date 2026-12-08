export const declared = 1;
// Violation: a value export missing from the channels in owners.json.
export function undeclared(): void {}
// Violation: enums are values.
export enum Mode {
  On,
  Off,
}
export type Shape = { id: string };
export interface Port {
  run(): void;
}
// Violation through `export *`: fromStar; its type exports are allowed.
export * from "./more";
export { value as renamed, default } from "./values";
export type { Service } from "./service";
export { type Other } from "./service";
