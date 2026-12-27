import assert from "node:assert/strict";
import { test } from "node:test";
import { judge } from "./judge.ts";
import type { ImageScores } from "./score.ts";

/** Forty pictures where our arm differs from the codec by the given amounts. */
function corpus(
  blurred: [number, number, number],
  structure: number,
  last: Partial<{ blurred: number; structure: number }> = {},
): ImageScores[] {
  return Array.from({ length: 40 }, (_, i) => {
    const noise = ((i * 7) % 11) / 50 - 0.1;
    const extra = i === 39 ? last : {};
    return {
      image: `picture ${i}`,
      scores: {
        "tier 3": {
          bytes: 411,
          blurred: blurred.map((d) => 3 + d + noise + (extra.blurred ?? 0)),
          falseStructure: 2 + structure + noise + (extra.structure ?? 0),
        },
        "webp <= tier 3": { bytes: 400, blurred: [3, 3, 3], falseStructure: 2 },
        "jpeg <= tier 3": { bytes: 400, blurred: [9, 9, 9], falseStructure: 0 },
      },
      fixedSize: {
        "webp <= tier 3": { 16: [3, 5, 5], 32: [3, 4, 5] },
      },
      ideal: { 8: [0, 0, 5], 16: [0, 0, 3], 32: [0, 0, 1] },
    };
  });
}

test("a clear gain wins, against the strongest codec", () => {
  const r = judge(corpus([-1, -1, -1], -1), "tier 3");
  assert.equal(r.rival, "webp <= tier 3");
  assert.equal(r.winsOnColour, true);
  assert.equal(r.staysClean, true);
  assert.deepEqual(r.decidedBy, []);
});

test("a gain at 32 px does not excuse a loss at 16 or 64 px", () => {
  assert.equal(judge(corpus([1, -1, -1], 0), "tier 3").winsOnColour, false);
  assert.equal(judge(corpus([-1, -1, 1], 0), "tier 3").winsOnColour, false);
});

test("a tie does not win", () => {
  assert.equal(judge(corpus([0, 0, 0], 0), "tier 3").winsOnColour, false);
});

test("more false structure than the codec is caught", () => {
  assert.equal(judge(corpus([-1, -1, -1], 2), "tier 3").staysClean, false);
});

test("less than one 8-bit level of false structure is forgiven", () => {
  assert.equal(judge(corpus([-1, -1, -1], 0.5), "tier 3").staysClean, true);
});

test("an answer that rests on one picture names it", () => {
  const r = judge(corpus([-0.2, -0.2, -0.2], 0, { blurred: 9 }), "tier 3");
  assert.equal(r.winsOnColour, false);
  assert.deepEqual(r.decidedBy, ["picture 39"]);
});

test("a codec that cannot fit every picture is not the rival", () => {
  const pictures = corpus([-1, -1, -1], 0);
  const first = pictures[0] as ImageScores;
  first.scores["webp <= tier 3"] = null;
  assert.equal(judge(pictures, "tier 3").rival, "jpeg <= tier 3");
});

test("a codec held to one size gets the size that suits the corpus", () => {
  const r = judge(corpus([0.5, 0.5, 0.5], 0), "tier 3");
  assert.equal(r.fixed?.edge, 32);
  assert.ok(Math.abs((r.fixed?.at32.mean ?? 0) + 0.5) < 0.05);
});

test("the equivalent thumbnail is read between the sizes measured", () => {
  const edge = judge(corpus([0, 0, 0], 0), "tier 3").equivalentEdge;
  assert.ok(Math.abs(edge - 16) < 0.5, String(edge));
});
