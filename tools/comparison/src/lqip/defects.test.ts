import assert from "node:assert/strict";
import { test } from "node:test";
import { type PictureScores, faults, judge } from "./accept.ts";
import { type Defects, defects } from "./defects.ts";
import type { Raster } from "./metrics.ts";

type Pixel = [number, number, number];

function picture(size: number, at: (x: number, y: number) => Pixel): Raster {
  const rgba = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    rgba.set([...at(i % size, Math.floor(i / size)), 255], i * 4);
  }
  return { rgba, width: size, height: size };
}

const WHITE: Pixel = [255, 255, 255];
const BLACK: Pixel = [0, 0, 0];
const square = picture(32, (x, y) =>
  x >= 12 && x < 20 && y >= 12 && y < 20 ? BLACK : WHITE,
);

test("a perfect copy has no faults", () => {
  assert.deepEqual(defects(square, square), {
    tint: 0,
    ripple: 0,
    overall: 0,
    shapes: 1,
    contrast: 1,
  });
});

test("blur within reach is not a fault", () => {
  // A ramp from the square's edge outwards: greys that a blur would give.
  const blurred = picture(32, (x, y) => {
    const d = Math.max(12 - x, x - 19, 12 - y, y - 19, 0);
    const v = Math.min(255, d * 42);
    return [v, v, v];
  });
  const got = defects(square, blurred);
  assert.ok(got.tint < 0.05 && got.ripple === 0, JSON.stringify(got));
});

test("a grey corner on white is a ripple", () => {
  const rippled = picture(32, (x, y) =>
    x < 8 && y < 3 ? [230, 230, 230] : WHITE,
  );
  const got = defects(
    picture(32, () => WHITE),
    rippled,
  );
  assert.ok(got.ripple > 5, JSON.stringify(got));
  assert.ok(got.tint < 0.05);
  // It covers 2.3% of the picture. Under 1% it is not counted.
  const speck = picture(32, (x, y) =>
    x < 3 && y < 3 ? [230, 230, 230] : WHITE,
  );
  assert.equal(
    defects(
      picture(32, () => WHITE),
      speck,
    ).ripple,
    0,
  );
});

test("a colour that is no blend of its surroundings is a tint", () => {
  const halves = (left: Pixel, right: Pixel) =>
    picture(32, (x) => (x < 16 ? left : right));
  const redAndGreen = halves([200, 60, 60], [60, 160, 60]);
  const flat = (p: Pixel) =>
    picture(32, (x) => (x < 14 ? [200, 60, 60] : x < 18 ? p : [60, 160, 60]));
  // Their blend is brownish and passes; a blue in the same place does not.
  assert.ok(defects(redAndGreen, flat([145, 120, 60])).tint < 1);
  assert.ok(defects(redAndGreen, flat([60, 60, 200])).tint > 5);
});

test("a colour from across the picture is still invented", () => {
  const corner = picture(32, (x) => (x < 4 ? [200, 40, 40] : [128, 128, 128]));
  const strayed = picture(32, (x) =>
    x < 4 ? [200, 40, 40] : x > 28 ? [160, 110, 110] : [128, 128, 128],
  );
  assert.ok(defects(corner, strayed).tint > 5);
});

test("a darker picture has the wrong overall colour", () => {
  const grey = (v: number) => picture(32, () => [v, v, v]);
  assert.ok(defects(grey(128), grey(110)).overall > 5);
  assert.ok(defects(grey(128), grey(120)).overall < 5);
});

test("lost shapes and blank results are measured", () => {
  const blank = defects(
    square,
    picture(32, () => [240, 240, 240]),
  );
  assert.ok(blank.contrast < 1e-9);
  const inverted = picture(32, (x, y) =>
    x >= 12 && x < 20 && y >= 12 && y < 20 ? WHITE : BLACK,
  );
  assert.ok(defects(square, inverted).shapes < -0.99);
});

test("one bad picture fails the whole set", (t) => {
  t.mock.method(console, "log", () => undefined);
  const good: Defects = {
    tint: 5,
    ripple: 3,
    overall: 5,
    shapes: 0,
    contrast: 0,
  };
  const scores = (bad: Defects): PictureScores[] =>
    (["photo", "graphic"] as const).map((content) => ({
      image: content,
      content,
      kind: "any",
      tiers: { 0: good, 1: good, 2: content === "graphic" ? bad : good },
    }));
  assert.deepEqual(faults({ ...good, ripple: 3.1 }), ["ripple"]);
  assert.equal(judge(scores(good)), true, "a limit itself passes");
  assert.equal(judge(scores({ ...good, tint: 5.1 })), false);
});
