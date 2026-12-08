// @ts-nocheck
// Violation: a computed specifier cannot be checked.
export const lazy = (name: string) => import(name);
export const fine = () => import("./page");
