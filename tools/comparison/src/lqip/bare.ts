/**
 * WebP and JPEG files without the bytes that are the same in every file.
 *
 * An application that makes its own thumbnails can drop those and put them back
 * before decoding, as Facebook did for the previews in its app. What is left is
 * three bytes of settings and the image data. `unpack` rebuilds the exact file,
 * which shows that nothing needed was left out.
 */

import sharp from "sharp";
import type { Raster } from "./metrics.ts";

export type BareCodec = "bare webp" | "bare jpeg";

/** The longest edge the packed size can hold. */
const MAX_EDGE = 128;

/** RIFF header, `VP8 ` chunk header, frame tag, start code and frame size. */
const WEBP_HEADER = 30;
/** The end-of-image marker. */
const JPEG_END = Buffer.from([0xff, 0xd9]);

function fail(why: string): never {
  throw new Error(`cannot pack this file: ${why}`);
}

/** Two 7-bit edges and a 2-bit field in two bytes. */
function packSize(width: number, height: number, extra: number): number[] {
  if (Math.max(width, height) > MAX_EDGE) fail("the picture is too large");
  const bits = (width - 1) | ((height - 1) << 7) | (extra << 14);
  return [bits & 0xff, bits >> 8];
}

function unpackSize(packed: Buffer): [number, number, number] {
  const bits = packed.readUInt16LE(0);
  return [(bits & 127) + 1, ((bits >> 7) & 127) + 1, bits >> 14];
}

/**
 * The length of the first partition takes one byte, so a file that needs more
 * can't be packed. Files anywhere near a placeholder's size never do.
 */
export function packWebp(file: Buffer): Buffer | null {
  if (file.toString("latin1", 0, 4) !== "RIFF") fail("not a WebP file");
  if (file.toString("latin1", 8, 16) !== "WEBPVP8 ") fail("not plain lossy");
  const tag = file.readUIntLE(20, 3);
  const [version, firstPartition] = [(tag >> 1) & 7, tag >> 5];
  if ((tag & 1) !== 0 || ((tag >> 4) & 1) !== 1) fail("not a shown key frame");
  if (version > 3) fail("an unknown profile");
  const [width, height] = [file.readUInt16LE(26), file.readUInt16LE(28)];
  if (firstPartition > 255) return null;
  const end = 20 + file.readUInt32LE(16);
  return Buffer.concat([
    Buffer.from([...packSize(width, height, version), firstPartition]),
    file.subarray(WEBP_HEADER, end),
  ]);
}

export function unpackWebp(packed: Buffer): Buffer {
  const [width, height, version] = unpackSize(packed);
  const data = packed.subarray(3);
  const chunk = data.length + 10;
  const padded = chunk + (chunk & 1);
  const file = Buffer.alloc(20 + padded);
  file.write("RIFF", 0, "latin1");
  file.writeUInt32LE(12 + padded, 4);
  file.write("WEBPVP8 ", 8, "latin1");
  file.writeUInt32LE(chunk, 16);
  const firstPartition = packed[2] ?? 0;
  file.writeUIntLE((firstPartition << 5) | (1 << 4) | (version << 1), 20, 3);
  file.set([0x9d, 0x01, 0x2a], 23);
  file.writeUInt16LE(width, 26);
  file.writeUInt16LE(height, 28);
  data.copy(file, WEBP_HEADER);
  return file;
}

/** A baseline JPEG with the standard Huffman tables, which need no storing. */
export function encodeJpeg(
  { rgba, width, height }: Raster,
  quality: number,
): Promise<Buffer> {
  return sharp(rgba, { raw: { width, height, channels: 4 } })
    .removeAlpha()
    .jpeg({ quality, progressive: false, optimiseCoding: false })
    .toBuffer();
}

/** Where the image data starts: after the start-of-scan segment. */
function scanStart(file: Buffer): number {
  let at = 2;
  while (file[at] === 0xff) {
    const marker = file[at + 1];
    at += 2 + file.readUInt16BE(at + 2);
    if (marker === 0xda) return at;
  }
  return fail("no start of scan");
}

export function packJpeg(
  file: Buffer,
  width: number,
  height: number,
  quality: number,
): Buffer {
  if (!file.subarray(-2).equals(JPEG_END)) fail("no end of image");
  return Buffer.concat([
    Buffer.from([...packSize(width, height, 0), quality]),
    file.subarray(scanStart(file), -2),
  ]);
}

/** The header depends only on the size and quality, so any picture has it. */
export async function unpackJpeg(packed: Buffer): Promise<Buffer> {
  const [width, height] = unpackSize(packed);
  const rgba = new Uint8Array(width * height * 4);
  const blank = await encodeJpeg({ rgba, width, height }, packed[2] ?? 0);
  return Buffer.concat([
    blank.subarray(0, scanStart(blank)),
    packed.subarray(3),
    JPEG_END,
  ]);
}
