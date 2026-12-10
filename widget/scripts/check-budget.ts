import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

// SC-09: the widget loads on third-party pages, often on mobile networks.
const BUDGET_BYTES = 40_000;
const bundle = new URL("../../public/widget.js", import.meta.url);

let source: Buffer;
try {
  source = readFileSync(bundle);
} catch {
  console.error(`Widget bundle not found at ${bundle.pathname}. Run the widget build first.`);
  process.exit(1);
}

const gzipped = gzipSync(source, { level: 9 }).length;
const summary = `widget.js: ${source.length} B raw, ${gzipped} B gzip (budget ${BUDGET_BYTES} B gzip)`;

if (gzipped > BUDGET_BYTES) {
  console.error(`${summary}: over budget`);
  process.exit(1);
}
console.log(summary);