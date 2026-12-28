/**
 * Work through a list in several processes at once. The metrics and codecs keep
 * one thread busy, so running them side by side in one process gains nothing.
 */

import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { text } from "node:stream/consumers";

const SHARD = "CHROMAHASH_SHARD";

/**
 * The results of `work` for every item, in the items' order.
 *
 * Runs the calling script again once per core, with the same arguments. Each
 * copy must reach this call with the same items. It does its share, prints it
 * and exits, so nothing after the call runs there and nothing else may print to
 * standard output.
 */
export async function sharded<T, R>(
  items: readonly T[],
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const mine = process.env[SHARD];
  if (mine !== undefined) {
    const [shard = 0, shards = 1] = mine.split("/").map(Number);
    const results: R[] = [];
    for (const item of items.filter((_, i) => i % shards === shard)) {
      results.push(await work(item));
    }
    process.stdout.write(JSON.stringify(results), () => process.exit(0));
    return new Promise(() => {});
  }
  const shards = Math.min(availableParallelism(), items.length);
  const parts = await Promise.all(
    Array.from({ length: shards }, async (_, shard) => {
      const child = spawn(process.execPath, process.argv.slice(1), {
        env: { ...process.env, [SHARD]: `${shard}/${shards}` },
        stdio: ["ignore", "pipe", "inherit"],
      });
      const exit = new Promise<number | null>((resolve, reject) => {
        child.on("error", reject);
        child.on("exit", resolve);
      });
      const [out, code] = await Promise.all([text(child.stdout), exit]);
      if (code !== 0) throw new Error(`part ${shard + 1} of ${shards} failed`);
      return JSON.parse(out) as R[];
    }),
  );
  return items.map((_, i) => parts[i % shards]?.[Math.floor(i / shards)] as R);
}

/** True in a copy started by {@link sharded}. */
export const isShard = process.env[SHARD] !== undefined;
