import assert from "node:assert/strict";
import { test } from "node:test";
import { type RingingScores, computeRinging } from "./local.ts";
import { REF_H, REF_W, boxDownscale, makeRgba } from "./test-rasters.ts";

const DEC = 32;

// Real edges to ring around, in mid-range values so that an overshoot is
// visible instead of clipping at 0 or 255.
const reference = makeRgba(REF_W, REF_H, (x, y) => {
  const band = x < REF_W / 2 ? 70 : 190;
  const v = y < REF_H / 2 ? band : 255 - band;
  return [v, v, v];
});
const lowpass = boxDownscale(reference, REF_W, REF_H, DEC, DEC);

function score(decoded: Uint8Array, ref = reference): RingingScores {
  const s = computeRinging(ref, decoded, REF_W, REF_H, DEC, DEC);
  assert.ok(s !== null);
  return s;
}

/** Add an oscillation across the vertical edge, as a cut-off series makes. */
function ripple(
  base: Uint8Array,
  amplitude: [number, number, number],
): Uint8Array {
  const out = new Uint8Array(base);
  for (let y = 0; y < DEC; y++) {
    for (let d = -5; d <= 5; d++) {
      const w = Math.cos((d * Math.PI) / 2.5) * (1 - Math.abs(d) / 6);
      const p = (y * DEC + DEC / 2 + d) * 4;
      for (const [c, a] of amplitude.entries()) {
        out[p + c] = Math.min(
          255,
          Math.max(0, Math.round((out[p + c] ?? 0) + a * w)),
        );
      }
    }
  }
  return out;
}

test("the picture itself scores 0", () => {
  const s = computeRinging(reference, reference, REF_W, REF_H, REF_W, REF_H);
  assert.equal(s?.ringing, 0);
});

// An average can't leave the range of what it averages, so anything above 0
// here is a false alarm. Sizes and shapes vary because a fault once hid in the
// ones not tried: flat ground with one hard edge, and fine repeating lines.
test("a plain blur scores exactly 0 at every size", () => {
  const W = 512;
  const H = 341;
  const logo = makeRgba(W, H, (x, y) => {
    const inMark = x > W * 0.2 && x < W * 0.55 && y > H * 0.25 && y < H * 0.7;
    return inMark ? [28, 78, 200] : [244, 244, 240];
  });
  const text = makeRgba(W, H, (x, y) =>
    y % 7 < 3 && x % 5 < 3 ? [20, 20, 20] : [250, 250, 250],
  );
  for (const ref of [logo, text]) {
    for (const long of [4, 6, 8, 12, 16, 24, 32, 64]) {
      const h = Math.max(1, Math.round((H * long) / W));
      const blurred = boxDownscale(ref, W, H, long, h);
      const s = computeRinging(ref, blurred, W, H, long, h);
      assert.equal(s?.ringing, 0, `${long}x${h}`);
    }
  }
});

test("an even tint is not ringing", () => {
  const tinted = lowpass.map((v, i) => (i % 4 === 3 ? v : v + 8));
  assert.ok(score(tinted).ringing < 0.5);
});

test("a gray ripple registers as lightness, and a larger one scores higher", () => {
  const large = score(ripple(lowpass, [30, 30, 30]));
  assert.ok(large.ringing > 1);
  assert.ok(large.ringingLuma > large.ringingChroma * 4);
  assert.ok(large.ringing > score(ripple(lowpass, [10, 10, 10])).ringing);
});

test("a coloured ripple registers as colour", () => {
  const flat = makeRgba(REF_W, REF_H, () => [128, 128, 128]);
  const flatSmall = boxDownscale(flat, REF_W, REF_H, DEC, DEC);
  const onFlat = score(ripple(flatSmall, [30, 0, -30]), flat);
  assert.ok(onFlat.ringingChroma > 1);
  assert.equal(onFlat.ringingLuma, 0);

  // Beside an edge one channel may stay in range while another leaves it, so
  // some of the ripple reads as lightness there.
  const s = score(ripple(lowpass, [30, 0, -30]));
  assert.ok(s.ringingChroma > s.ringingLuma * 1.5);
  const total = s.ringingLuma ** 2 + s.ringingChroma ** 2;
  assert.ok(Math.abs(s.ringing ** 2 - total) < 1e-6 * total);
});

test("tiny pictures score a number", () => {
  const solid = makeRgba(8, 8, () => [120, 120, 120]);
  const one = makeRgba(1, 1, () => [120, 120, 120]);
  assert.equal(computeRinging(solid, one, 8, 8, 1, 1)?.ringing, 0);
  assert.equal(computeRinging(one, one, 1, 1, 1, 1)?.ringing, 0);
});
