import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ciede2000 } from "./ciede2000.ts";
import {
  type Raster,
  blurredDeltaE,
  display,
  falseStructure,
  shrink,
} from "./metrics.ts";
import { PATTERNS, blend, truncateSeries } from "./patterns.ts";

/** The best a `longEdge` placeholder can do: the averaged picture, displayed. */
function idealBlur(p: Raster, longEdge: number): Raster {
  return display(shrink(p, longEdge), p.width, p.height);
}

test("CIEDE2000 reproduces the published pairs", () => {
  const file = path.resolve(
    import.meta.dirname,
    "../../metric-reference/sharma-ciede2000.json",
  );
  const { pairs } = JSON.parse(readFileSync(file, "utf8")) as {
    pairs: [number, number, number, number, number, number, number][];
  };
  assert.ok(pairs.length >= 30);
  for (const [L1, a1, b1, L2, a2, b2, published] of pairs) {
    const got = ciede2000([L1, a1, b1], [L2, a2, b2]);
    assert.ok(Math.abs(got - published) < 1e-4, `${got} is not ${published}`);
  }
});

for (const [name, pattern] of Object.entries(PATTERNS)) {
  test(`${name}: a perfect copy scores zero`, () => {
    assert.equal(falseStructure(pattern, pattern), 0);
    assert.equal(blurredDeltaE(pattern, pattern, 32), 0);
  });

  test(`${name}: blur is free, ringing is not`, () => {
    const series = truncateSeries(pattern, 20);
    const blurs = [32, 64, 128].map((e) => idealBlur(pattern, e));
    for (const b of blurs) assert.equal(falseStructure(pattern, b), 0);
    // Two places a halo cannot show: a picture with no edge, and one so busy
    // that every level is already present nearby. The second is a blind spot.
    if (name === "flat grey" || name === "text-like bars") {
      const ringing = blend(blurs[0] as Raster, series, 1.5);
      assert.ok(falseStructure(pattern, ringing) < 0.5);
      return;
    }
    const base = blurs[0] as Raster;
    const scores = [0, 0.5, 1, 1.5].map((a) =>
      falseStructure(pattern, blend(base, series, a)),
    );
    for (let i = 1; i < scores.length; i++) {
      assert.ok((scores[i] ?? 0) > (scores[i - 1] ?? 0), scores.join(" "));
    }
  });
}
