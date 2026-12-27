import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { Semaphore, mapConcurrent } from "./pool.ts";

test("results keep their input order whichever finishes first", async () => {
  const items = Array.from({ length: 20 }, (_, i) => i);
  for (const jobs of [1, 3, 50]) {
    const finished: number[] = [];
    const out = await mapConcurrent(items, jobs, async (n) => {
      await sleep((n * 7) % 5);
      finished.push(n);
      return n * n;
    });
    assert.deepEqual(
      out,
      items.map((n) => n * n),
    );
    // Without this the wide runs could pass by finishing in order.
    if (jobs > 1) assert.notDeepEqual(finished, items);
  }
  assert.deepEqual(await mapConcurrent([], 4, async (n) => n), []);
});

test("a semaphore never admits more than its permits, even after a failure", async () => {
  const gate = new Semaphore(2);
  let running = 0;
  let most = 0;
  const outcomes = await Promise.allSettled(
    Array.from({ length: 9 }, (_, i) =>
      gate.run(async () => {
        most = Math.max(most, ++running);
        await sleep(1);
        running--;
        if (i % 3 === 0) throw new Error("failed");
      }),
    ),
  );
  assert.equal(most, 2);
  assert.equal(outcomes.filter((o) => o.status === "rejected").length, 3);
  assert.throws(() => new Semaphore(0));
});
