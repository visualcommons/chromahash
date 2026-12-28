import assert from "node:assert/strict";
import { test } from "node:test";
import { aspectFidelity, log2ToPct } from "./aspect.ts";

const declared = (width: number, height: number) =>
  ({ kind: "declared", width, height }) as const;

test("the right shape has no error and moves nothing", () => {
  const s = aspectFidelity(declared(32, 21), 32, 21);
  assert.deepEqual([s?.log2Error, s?.errorPct, s?.reflowPx], [0, 0, 0]);
});

test("too wide and too narrow by the same factor score the same", () => {
  const wide = aspectFidelity(declared(110, 100), 100, 100);
  const narrow = aspectFidelity(declared(100, 110), 100, 100);
  assert.ok(wide !== null && narrow !== null && wide.log2Error > 0);
  assert.ok(Math.abs(wide.log2Error - narrow.log2Error) < 1e-12);
});

test("no declared shape is not a perfect one, and bad sizes are declined", () => {
  assert.equal(
    aspectFidelity({ kind: "absent", reason: "none" }, 32, 21),
    null,
  );
  assert.equal(aspectFidelity(declared(0, 10), 32, 21), null);
  assert.equal(aspectFidelity(declared(10, 10), 0, 21), null);
});

test("the percentage is the logarithm in other units", () => {
  const s = aspectFidelity(declared(32, 21), 3, 2);
  assert.ok(s !== null);
  assert.ok(Math.abs(log2ToPct(s.log2Error) - s.errorPct) < 1e-12);
});

test("a placeholder that is too short pushes the page down", () => {
  const s = aspectFidelity(declared(100, 50), 100, 100);
  assert.equal(s?.reflowPx, 500);
});
