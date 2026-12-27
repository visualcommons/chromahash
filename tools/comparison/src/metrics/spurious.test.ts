import assert from "node:assert/strict";
import { test } from "node:test";
import { type SpuriousScores, computeSpurious } from "./spurious.ts";
import { REF_H, REF_W, boxDownscale, makeRgba } from "./test-rasters.ts";

const W = 64;
const H = 48;
/** Smooth structure along both axes. */
const reference = makeRgba(REF_W, REF_H, (x, y) => {
  const a = Math.sin((x / REF_W) * 6) * 40 + Math.cos((y / REF_H) * 4) * 30;
  return [128 + a, 120 + a * 0.5, 140 - a * 0.3];
});
const blurred = boxDownscale(reference, REF_W, REF_H, W, H);

function score(decoded: Uint8Array, grid?: number): SpuriousScores {
  const s = computeSpurious(reference, decoded, REF_W, REF_H, W, H, grid);
  assert.ok(s !== null);
  return s;
}

/** Add a wave of `fx` cycles across the width and `fy` down the height. */
function wave(fx: number, fy: number, amplitude: number): Uint8Array {
  const out = new Uint8Array(blurred);
  for (let i = 0; i < out.length; i++) {
    if (i % 4 === 3) continue;
    const x = ((i >> 2) % W) + 0.5;
    const y = Math.floor((i >> 2) / W) + 0.5;
    const v =
      amplitude *
      Math.cos((2 * Math.PI * fx * x) / W) *
      Math.cos((2 * Math.PI * fy * y) / H);
    out[i] = Math.min(255, Math.max(0, Math.round((out[i] ?? 0) + v)));
  }
  return out;
}

/** Pull every colour part of the way to `centre`. */
const flatten = (centre: number, keep: number) =>
  blurred.map((v, i) =>
    i % 4 === 3 ? v : Math.round(centre + (v - centre) * keep),
  );

test("the picture itself and any plain blur of it score exactly 0", () => {
  const w = 512;
  const h = 341;
  const pictures = {
    logo: makeRgba(w, h, (x, y) =>
      x > w * 0.2 && x < w * 0.55 && y > h * 0.25 && y < h * 0.7
        ? [28, 78, 200]
        : [244, 244, 240],
    ),
    text: makeRgba(w, h, (x, y) =>
      y % 7 < 3 && x % 5 < 3 ? [20, 20, 20] : [250, 250, 250],
    ),
    ramp: makeRgba(w, h, (x, y) => [
      Math.round((x / (w - 1)) * 255),
      Math.round((y / (h - 1)) * 255),
      128,
    ]),
  };
  for (const [name, ref] of Object.entries(pictures)) {
    for (const long of [4, 8, 16, 32, 64, 128, 256, 512]) {
      const short = Math.max(1, Math.round((h * long) / w));
      const small = boxDownscale(ref, w, h, long, short);
      const s = computeSpurious(ref, small, w, h, long, short);
      assert.deepEqual([s?.spurious, s?.deficit], [0, 0], `${name} ${long}`);
    }
  }
});

test("a blur also scores exactly 0 on any shared grid", () => {
  for (const [w, h] of [
    [16, 12],
    [32, 24],
    [64, 48],
    [128, 96],
  ] as const) {
    const small = boxDownscale(reference, REF_W, REF_H, w, h);
    for (const grid of [8, 16, 32, 64, 128]) {
      const s = computeSpurious(reference, small, REF_W, REF_H, w, h, grid);
      assert.deepEqual([s?.spurious, s?.deficit], [0, 0], `${w} on ${grid}`);
    }
  }
});

test("a shared grid only matters when it is smaller than the picture", () => {
  const decoded = wave(12, 0, 24);
  const own = score(decoded);
  for (const grid of [W, W * 2, 512]) {
    assert.deepEqual(score(decoded, grid), own);
  }
  assert.notEqual(score(decoded, 16).spurious, own.spurious);
});

test("invented structure is spurious, more of it scores higher", () => {
  const s = score(wave(12, 0, 24));
  assert.ok(s.spurious > 1 && s.deficit < 0.05);
  assert.ok(s.spurious > score(wave(12, 0, 8)).spurious);
});

test("lost structure is a deficit, and never spurious", () => {
  for (const s of [score(flatten(128, 0.4)), score(flatten(124, 0.5))]) {
    // Rounding to 8 bits may leave a trace.
    assert.ok(s.deficit > 1 && s.spurious < 0.05);
  }
});

test("stripes are told apart by direction, and the parts add up", () => {
  const across = score(wave(12, 0, 24));
  assert.ok(across.spuriousVertical > across.spuriousHorizontal * 4);
  assert.ok(across.spuriousVertical > across.spuriousDiagonal * 4);
  const down = score(wave(0, 12, 24));
  assert.ok(down.spuriousHorizontal > down.spuriousVertical * 4);
  assert.ok(down.spuriousHorizontal > down.spuriousDiagonal * 4);
  const slanted = score(wave(9, 9, 24));
  assert.ok(slanted.spuriousDiagonal > slanted.spuriousVertical);
  assert.ok(slanted.spuriousDiagonal > slanted.spuriousHorizontal);
  const total =
    across.spuriousVertical ** 2 +
    across.spuriousHorizontal ** 2 +
    across.spuriousDiagonal ** 2;
  assert.ok(Math.abs(across.spurious ** 2 - total) < 1e-6 * total);
});

test("a tiny picture scores a number, and a single pixel is declined", () => {
  const solid = makeRgba(8, 8, () => [120, 120, 120]);
  const small = boxDownscale(solid, 8, 8, 2, 2);
  assert.equal(computeSpurious(solid, small, 8, 8, 2, 2)?.spurious, 0);
  const one = makeRgba(1, 1, () => [120, 120, 120]);
  assert.equal(computeSpurious(one, one, 1, 1, 1, 1), null);
});
