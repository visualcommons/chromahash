/** Placeholders of a picture the visitor picks, made in their own browser. */

import { ChromaHash, init } from "@visualcommons/chromahash";
import { decode as decodeBlurHash, encode as encodeBlurHash } from "blurhash";
import { rgbaToThumbHash, thumbHashToRGBA } from "thumbhash";

/** The sizes the site's own pictures are encoded at. */
const INPUT_EDGE = 512;
const SMALL_EDGE = 100;
const WEBP_BUDGET = 108;
const WEBP_EDGES = [8, 12, 16, 24, 32, 48];

interface Result {
  name: string;
  size: string;
  /** Null when this browser can't make it. */
  picture: ImageData | null;
}

function pixels(source: CanvasImageSource, w: number, h: number, fill = "") {
  const canvas = new OffscreenCanvas(w, h);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser can't read pictures.");
  if (fill !== "") {
    context.fillStyle = fill;
    context.fillRect(0, 0, w, h);
  }
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, w, h);
  return { canvas, data: context.getImageData(0, 0, w, h) };
}

const fit = (w: number, h: number, edge: number) => {
  const k = Math.min(1, edge / Math.max(w, h));
  return [
    Math.max(1, Math.round(w * k)),
    Math.max(1, Math.round(h * k)),
  ] as const;
};

const image = (rgba: ArrayLike<number>, w: number, h: number) =>
  new ImageData(new Uint8ClampedArray(rgba), w, h);

function difference(a: ImageData, b: ImageData): number {
  let sum = 0;
  for (let i = 0; i < a.data.length; i++) {
    sum += ((a.data[i] ?? 0) - (b.data[i] ?? 0)) ** 2;
  }
  return sum;
}

/**
 * The picture itself out of a WebP file. Browsers add metadata that can weigh
 * more than the whole budget, and a pipeline would not store it.
 */
async function bareWebp(file: Blob): Promise<Blob> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  // After "RIFF", the size and "WEBP", each part has a name, a size and content
  // padded to an even length.
  for (let at = 12; at + 8 <= bytes.length; ) {
    const name = String.fromCharCode(...bytes.subarray(at, at + 4));
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + (size % 2);
    if (name === "VP8 " || name === "VP8L") {
      const head = bytes.slice(0, 12);
      new DataView(head.buffer).setUint32(4, 4 + end - at, true);
      return new Blob([head, bytes.slice(at, end)], { type: "image/webp" });
    }
    at = end;
  }
  return file;
}

/** The WebP file within the budget that is closest once both are blurred. */
async function smallWebp(bitmap: ImageBitmap): Promise<Result> {
  const [w, h] = fit(bitmap.width, bitmap.height, 32);
  const wanted = pixels(bitmap, w, h, "#fff").data;
  let best: { error: number; bytes: number; picture: ImageData } | null = null;
  for (const edge of WEBP_EDGES) {
    const [ew, eh] = fit(bitmap.width, bitmap.height, edge);
    const { canvas } = pixels(bitmap, ew, eh, "#fff");
    let low = 0;
    let high = 101;
    let file: Blob | null = null;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      const made = await canvas.convertToBlob({
        type: "image/webp",
        quality: middle / 100,
      });
      if (made.type !== "image/webp") {
        return {
          name: "WebP",
          size: "not available in this browser",
          picture: null,
        };
      }
      const bare = await bareWebp(made);
      if (bare.size <= WEBP_BUDGET) {
        low = middle;
        file = bare;
      } else {
        high = middle;
      }
    }
    if (!file) continue;
    const decoded = await createImageBitmap(file);
    const error = difference(wanted, pixels(decoded, w, h).data);
    if (best === null || error < best.error) {
      const picture = pixels(decoded, ew, eh).data;
      best = { error, bytes: file.size, picture };
    }
  }
  return best
    ? { name: "WebP", size: `${best.bytes} bytes`, picture: best.picture }
    : {
        name: "WebP",
        size: `no file fits ${WEBP_BUDGET} bytes`,
        picture: null,
      };
}

export async function placeholders(bitmap: ImageBitmap): Promise<Result[]> {
  await init();
  const { width, height } = bitmap;
  const [w, h] = fit(width, height, INPUT_EDGE);
  const input = new Uint8Array(pixels(bitmap, w, h).data.data);
  const chroma = [1, 2].map((tier): Result => {
    const hash = ChromaHash.encodeWithQuality(w, h, input, "sRGB", tier);
    const out = hash.decode();
    return {
      name: "ChromaHash",
      size: `${hash.hash.length} bytes`,
      picture: image(out.rgba, out.w, out.h),
    };
  });

  const [sw, sh] = fit(width, height, SMALL_EDGE);
  const thumb = rgbaToThumbHash(sw, sh, pixels(bitmap, sw, sh).data.data);
  const thumbOut = thumbHashToRGBA(thumb);

  // A BlurHash can't store transparency or shape: it gets white, and the shape.
  const blur = encodeBlurHash(
    pixels(bitmap, sw, sh, "#fff").data.data,
    sw,
    sh,
    4,
    4,
  );
  const [bw, bh] = fit(width, height, 32);

  const [small, large] = chroma as [Result, Result];
  return [
    small,
    {
      name: "ThumbHash",
      size: `${thumb.length} bytes`,
      picture: image(thumbOut.rgba, thumbOut.w, thumbOut.h),
    },
    {
      name: "BlurHash",
      size: `${blur.length} characters`,
      picture: image(decodeBlurHash(blur, bw, bh), bw, bh),
    },
    large,
    await smallWebp(bitmap),
  ];
}

const form = document.querySelector<HTMLFormElement>("#try");
const input = form?.querySelector<HTMLInputElement>("input[type=file]");
const status = document.querySelector<HTMLElement>("#status");
const results = document.querySelector<HTMLElement>("#results");
const template = document.querySelector<HTMLTemplateElement>("#cell");
let latest = 0;

function cell(
  name: string,
  size: string,
  media: HTMLElement | null,
  ratio: string,
) {
  const node = template?.content.firstElementChild?.cloneNode(
    true,
  ) as HTMLElement;
  const frame = node.querySelector<HTMLElement>(".frame");
  frame?.style.setProperty("--ratio", ratio);
  if (media) frame?.append(media);
  const [title, detail] = node.querySelectorAll("figcaption > *");
  if (title) title.textContent = name;
  if (detail) detail.textContent = size;
  return node;
}

async function show(file: Blob): Promise<void> {
  if (!status || !results) return;
  const turn = ++latest;
  status.textContent = "Making placeholders…";
  try {
    const bitmap = await createImageBitmap(file);
    const made = await placeholders(bitmap);
    // A picture chosen meanwhile replaces this one.
    if (turn !== latest) return;
    const ratio = `${bitmap.width} / ${bitmap.height}`;
    const original = document.createElement("canvas");
    const [w, h] = fit(bitmap.width, bitmap.height, 1200);
    original.width = w;
    original.height = h;
    original.getContext("2d")?.drawImage(bitmap, 0, 0, w, h);
    const cells = made.map((r) => {
      if (!r.picture) return cell(r.name, r.size, null, ratio);
      const canvas = document.createElement("canvas");
      canvas.width = r.picture.width;
      canvas.height = r.picture.height;
      canvas.getContext("2d")?.putImageData(r.picture, 0, 0);
      return cell(r.name, r.size, canvas, ratio);
    });
    results.replaceChildren(
      cell("Original", `${bitmap.width} × ${bitmap.height}`, original, ratio),
      ...cells,
    );
    status.textContent = "Done. Nothing left your device.";
  } catch {
    if (turn === latest) {
      status.textContent =
        "This file could not be opened as a picture. Try a JPEG, PNG or WebP.";
    }
  }
}

if (form && input) {
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) show(file);
  });
  form.addEventListener("dragover", (event) => {
    event.preventDefault();
    form.classList.add("over");
  });
  form.addEventListener("dragleave", () => form.classList.remove("over"));
  form.addEventListener("drop", (event) => {
    event.preventDefault();
    form.classList.remove("over");
    const file = event.dataTransfer?.files[0];
    if (file) show(file);
  });
  for (const button of form.querySelectorAll<HTMLButtonElement>(
    "[data-sample]",
  )) {
    button.addEventListener("click", async () => {
      const response = await fetch(button.dataset.sample ?? "");
      show(await response.blob());
    });
  }
}
