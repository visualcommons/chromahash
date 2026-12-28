import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import {
  encodeJpeg,
  packJpeg,
  packWebp,
  unpackJpeg,
  unpackWebp,
} from "./bare.ts";
import { type Raster, shrink } from "./metrics.ts";
import { PATTERNS } from "./patterns.ts";

const SIZES = [8, 16, 32, 128];
const QUALITIES = [1, 20, 50, 100];

const shapes = Object.values(PATTERNS).flatMap((p) => [
  p,
  // Wide, so that the two edges differ.
  {
    rgba: p.rgba.subarray(0, p.width * 4 * Math.ceil(p.height / 3)),
    width: p.width,
    height: Math.ceil(p.height / 3),
  },
]);

async function everyFile(check: (t: Raster, q: number) => Promise<void>) {
  for (const shape of shapes) {
    for (const size of SIZES) {
      const t = shrink(shape, size);
      for (const q of QUALITIES) await check(t, q);
    }
  }
}

test("a WebP file comes back from its packed form byte for byte", async () => {
  let packedFiles = 0;
  await everyFile(async (t, quality) => {
    const file = await sharp(t.rgba, {
      raw: { width: t.width, height: t.height, channels: 4 },
    })
      .removeAlpha()
      .webp({ quality, effort: 6 })
      .toBuffer();
    const packed = packWebp(file);
    if (packed === null) {
      assert.ok(file.length > 256, "only a large file may be refused");
      return;
    }
    packedFiles++;
    assert.ok(file.length - packed.length >= 27);
    assert.deepEqual(unpackWebp(packed), file);
  });
  assert.ok(packedFiles > 100);
});

test("a JPEG file comes back from its packed form byte for byte", async () => {
  await everyFile(async (t, quality) => {
    const file = await encodeJpeg(t, quality);
    const packed = packJpeg(file, t.width, t.height, quality);
    assert.ok(file.length - packed.length > 500);
    assert.deepEqual(await unpackJpeg(packed), file);
  });
});
