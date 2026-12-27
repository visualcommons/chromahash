/**
 * Join the shards of one scoring run into a single file, ordered by picture so
 * the result does not depend on how the work was divided.
 *
 *   node dist/lqip/merge.js OUT.json SHARD.json [SHARD.json ...]
 */

import { readFileSync, writeFileSync } from "node:fs";
import type { ImageScores } from "./score.ts";

const [, , out, ...shards] = process.argv;
if (!out || shards.length === 0) {
  throw new Error("usage: merge.js OUT.json SHARD.json [SHARD.json ...]");
}
const all = shards
  .flatMap((f) => JSON.parse(readFileSync(f, "utf8")) as ImageScores[])
  .sort((a, b) => (a.image < b.image ? -1 : 1));
if (new Set(all.map((s) => s.image)).size !== all.length) {
  throw new Error("a picture appears in more than one shard");
}
writeFileSync(out, `[\n${all.map((s) => JSON.stringify(s)).join(",\n")}\n]\n`);
console.log(`${out}: ${all.length} pictures`);
