/**
 * Fails if docs/backend/openapi-mobile.json has no paths (empty shell).
 * Usage: node scripts/check-openapi-mobile-paths.mjs
 */
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const path = resolve(root, "docs/backend/openapi-mobile.json");
const doc = JSON.parse(readFileSync(path, "utf8"));
const paths = doc.paths && typeof doc.paths === "object" ? doc.paths : null;
const count = paths ? Object.keys(paths).length : 0;

if (!paths || count === 0) {
  console.error(`FAIL: ${path} has no paths (got ${count}). Regenerate from existing web routes — see docs/backend/15-mobile-v1-routes.md.`);
  process.exit(1);
}

console.log(`OK: openapi-mobile.json has ${count} paths`);
