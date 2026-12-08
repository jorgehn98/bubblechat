// Violation: require() creates an edge like import does.
const db = require("@/platform/db");
// Violation: a computed require cannot be checked.
const name = "x";
const other = require(name);

export const legacy = [db, other];
