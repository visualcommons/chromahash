import assert from "node:assert/strict";
import { test } from "node:test";
import { hardEdgeShare } from "./hard-edges.ts";
import { type Raster, display, shrink } from "./metrics.ts";
import { PATTERNS } from "./patterns.ts";

const pattern = (name: string) => PATTERNS[name] as Raster;

/** Seeded noise with a large pixel-to-pixel contrast and no edges. */
function noise(): Raster {
  const rgba = new Uint8Array(256 * 256 * 4);
  let state = 1;
  for (let i = 0; i < rgba.length; i += 4) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    const v = 60 + ((state >>> 16) % 136);
    rgba.set([v, v, v, 255], i);
  }
  return { rgba, width: 256, height: 256 };
}

test("a flat picture has no hard edges", () => {
  assert.equal(hardEdgeShare(pattern("flat grey")), 0);
});

test("one vertical edge covers its own columns only", () => {
  const share = hardEdgeShare(pattern("vertical edge"));
  assert.ok(share > 1 / 512 && share < 4 / 512, String(share));
});

test("more edges score higher", () => {
  const one = hardEdgeShare(pattern("vertical edge"));
  assert.ok(hardEdgeShare(pattern("checkerboard")) > 3 * one);
});

test("noise and blur are not hard edges", () => {
  const edge = pattern("vertical edge");
  const blurred = display(shrink(edge, 32), edge.width, edge.height);
  assert.ok(hardEdgeShare(noise()) < 0.002, String(hardEdgeShare(noise())));
  assert.equal(hardEdgeShare(blurred), 0);
});
