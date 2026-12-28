import { execFileSync } from "node:child_process";
import path from "node:path";
import { rgbaToDataUri } from "../image-loader.ts";
import { computeAllMetrics } from "../metrics.ts";
import type { FormatAdapter, FormatResult, ImageInput } from "../types.ts";

/** The release build of the reference encoder and decoder. */
export const RUST_CLI = path.resolve(
  import.meta.dirname,
  "../../../../rust/target/release/examples/encode_stdin",
);

const GAMUTS = ["srgb", "displayp3", "adobergb", "bt2020", "prophoto"];

export function encodeViaRust(
  w: number,
  h: number,
  rgba: Uint8Array,
  gamut: string,
  tier: number,
): Uint8Array {
  return execFileSync(RUST_CLI, ["encode", String(w), String(h), gamut], {
    input: rgba,
    timeout: 30_000,
    env: { ...process.env, CHROMAHASH_TIER: String(tier) },
  });
}

/** Decode to `outGamut`, at the natural size or no larger than `cap`. */
export function decodeViaRust(
  hash: Uint8Array,
  outGamut: string,
  cap?: readonly [number, number],
): { w: number; h: number; rgba: Uint8Array } {
  const output = execFileSync(
    RUST_CLI,
    ["decode", ...(cap ?? []).map(String)],
    {
      input: hash,
      timeout: 30_000,
      env: { ...process.env, CHROMAHASH_OUT: outGamut },
    },
  );
  const newline = output.indexOf(0x0a);
  const [w = 0, h = 0] = output
    .subarray(0, newline)
    .toString("ascii")
    .split(" ")
    .map(Number);
  return { w, h, rgba: new Uint8Array(output.subarray(newline + 1)) };
}

export class ChromaHashAdapter implements FormatAdapter {
  constructor(
    readonly name: string,
    private readonly tier: number,
  ) {}

  async process(input: ImageInput): Promise<FormatResult> {
    const { smallWidth: w, smallHeight: h, smallRgba: rgba } = input;
    const gamut = GAMUTS.includes(input.gamut ?? "") ? input.gamut : undefined;
    const encoded = encodeViaRust(w, h, rgba, gamut ?? "srgb", this.tier);

    // Never larger than what was encoded. Every format is scored in sRGB.
    const cap = [w, h] as const;
    const decoded = decodeViaRust(encoded, "srgb", cap);
    // The shape the hash declares, which a decode that met the cap hides.
    const natural =
      decoded.w >= w || decoded.h >= h
        ? decodeViaRust(encoded, "srgb")
        : decoded;

    // The preview keeps Display P3 colour, tagged so the browser shows it.
    const p3 = gamut === "displayp3";
    const preview = p3 ? decodeViaRust(encoded, "displayp3", cap) : decoded;
    const dataUri = await rgbaToDataUri(
      preview.rgba,
      preview.w,
      preview.h,
      p3 ? "p3" : undefined,
    );

    const scores = await computeAllMetrics(
      input.metricReferenceRgba ?? input.referenceRgba,
      input.referenceWidth,
      input.referenceHeight,
      decoded.rgba,
      decoded.w,
      decoded.h,
    );
    return {
      formatName: this.name,
      encodedSizeBytes: encoded.length,
      decodedWidth: decoded.w,
      decodedHeight: decoded.h,
      dataUri,
      ...scores,
      intrinsicSize: { kind: "declared", width: natural.w, height: natural.h },
    };
  }
}
