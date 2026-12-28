import { isReal } from "./corpus.ts";
import { esc } from "./html.ts";
import { layoutStyles, renderLayoutTab } from "./report-layout.ts";
import { metricTh, renderMetricsTab } from "./report-metrics.ts";
import { PAGE_SCRIPT, PAGE_STYLE } from "./report-page.ts";
import { type ImageEntry, computeFormatStats } from "./report-stats.ts";
import type { FormatStat, ImageCategory } from "./types.ts";

/**
 * Provenance metadata stamped into the report footer for record-keeping.
 */
export interface ReportMeta {
  /** Full commit SHA the report was built from, or null when unknown. */
  commit: string | null;
  /** Base repository URL (e.g. https://github.com/visualcommons/chromahash), or null. */
  repoUrl: string | null;
  /** Pre-formatted generation timestamp, e.g. "2026-05-29 14:32 UTC". */
  generatedAt: string;
}

/**
 * Render the report footer: always shows the generation time, and the source
 * commit (linked to the repo when a repoUrl is available) when known.
 */
function reportFooter(meta: ReportMeta): string {
  let commitHtml = "";
  if (meta.commit) {
    const short = meta.commit.slice(0, 12);
    const inner = meta.repoUrl
      ? `<a href="${meta.repoUrl}/commit/${meta.commit}"><code>${short}</code></a>`
      : `<code>${short}</code>`;
    commitHtml = ` &middot; commit ${inner}`;
  }
  return `<footer class="report-footer">ChromaHash Comparison Report &middot; generated ${meta.generatedAt}${commitHtml}</footer>`;
}

/**
 * Long edge, in CSS px, of the normalization box every preview is scaled into.
 * Matches the report's historical max-height cap, so page length is unchanged.
 */
const PREVIEW_BOX_LONG_EDGE = 150;
/**
 * Floor on a rendered edge. The `dim-*` fixtures reach 1x100 and 100x1, which
 * contain-fit to a ~1.5px sliver -- present, but impossible to actually look
 * at. Clamping the short edge up stretches that one axis; the true decode
 * dimensions stay printed in every cell's label, so the distortion is
 * disclosed rather than hidden.
 */
const PREVIEW_MIN_EDGE = 8;

/** A rendered size in CSS pixels. */
interface Box {
  w: number;
  h: number;
}

/**
 * The per-row normalization box: the original's aspect ratio with its long edge
 * at {@link PREVIEW_BOX_LONG_EDGE}, short edge floored at {@link PREVIEW_MIN_EDGE}.
 * Every cell in the row -- original, each format, each language harness -- is
 * laid out in a box of exactly this size, so formats are compared at one scale
 * instead of at whatever resolution each happens to decode to.
 */
function rowBox(width: number, height: number): Box {
  if (!(width > 0) || !(height > 0)) {
    return { w: PREVIEW_BOX_LONG_EDGE, h: PREVIEW_BOX_LONG_EDGE };
  }
  const scale = PREVIEW_BOX_LONG_EDGE / Math.max(width, height);
  return {
    w: Math.max(PREVIEW_MIN_EDGE, Math.round(width * scale)),
    h: Math.max(PREVIEW_MIN_EDGE, Math.round(height * scale)),
  };
}

/**
 * Contain-fit a decode of `width`x`height` inside the row box, flooring each
 * rendered edge at {@link PREVIEW_MIN_EDGE}. Contain (never cover, never
 * stretch) is what keeps a format that decodes to a different aspect than the
 * source visibly letterboxed instead of silently distorted -- e.g. a square 4x4
 * WebP against a 827x852 original. Upscaling is the point: a 4x4 decode is
 * magnified ~37x so it is actually visible, and `image-rendering: pixelated`
 * keeps that honest by showing its 16 flat samples as 16 flat blocks.
 */
function fitInBox(width: number, height: number, box: Box): Box {
  if (!(width > 0) || !(height > 0)) return box;
  const scale = Math.min(box.w / width, box.h / height);
  return {
    w: Math.max(PREVIEW_MIN_EDGE, Math.round(width * scale)),
    h: Math.max(PREVIEW_MIN_EDGE, Math.round(height * scale)),
  };
}

/** Inline `style` sizing a media element to a fitted box. */
function sizeStyle(box: Box): string {
  return `width:${box.w}px;height:${box.h}px`;
}

/** Custom properties that fix a cell's media area to the row box. */
function boxVars(box: Box): string {
  return `--box-w:${box.w}px;--box-h:${box.h}px`;
}

/** Format a nullable metric to fixed precision, or "N/A". */
function fmt(v: number | null, digits: number): string {
  return v !== null ? v.toFixed(digits) : "N/A";
}

/** Wrap a value in a good/warn/bad colour span using ascending thresholds (lower is better). */
function gradeCell(
  v: number | null,
  digits: number,
  good: number,
  warn: number,
): string {
  if (v === null) return "N/A";
  const cls =
    v < good ? "metric-good" : v < warn ? "metric-warn" : "metric-bad";
  return `<span class="${cls}">${v.toFixed(digits)}</span>`;
}

/** Format a [lo, hi] confidence interval, or "N/A". */
function fmtCi(ci: [number, number] | null, digits: number): string {
  return ci !== null
    ? `${ci[0].toFixed(digits)}&ndash;${ci[1].toFixed(digits)}`
    : "N/A";
}

/**
 * The cross-format statistics table.
 *
 * Every metric column header links to that metric's entry on the Metrics tab —
 * the report's rule is that a number may not appear without a definition
 * reachable in one click.
 */
function formatStatsTable(stats: FormatStat[]): string {
  // A format with fewer images than the widest one could not represent the
  // budget everywhere; its means cover a subset and the table has to say so.
  const maxImages = stats.reduce((m, x) => Math.max(m, x.images), 0);
  // The blurred "as-rendered" column only appears when the run computed it.
  const hasBlurred = stats.some((s) => s.avgCiedeBlurred !== null);
  const hasRinging = stats.some((s) => s.avgRinging !== null);
  const hasSpurious = stats.some((s) => s.avgSpurious !== null);
  // Deficit is measured in the same pass, on the same grid and in the same
  // units as spurious, so it appears under the same condition. The pair is the
  // reading: a report showing only the invented half leaves a reader exactly
  // where the aggregate fidelity scores do, unable to tell a placeholder that
  // is merely soft from one that has replaced the picture with its own.
  const hasDeficit = stats.some((s) => s.avgDeficit !== null);
  return `<div class="table-scroll"><table>
<tr><th>Format</th><th>Images</th><th>Avg Size (B)</th>${metricTh("ciede2000", "Avg ")}${metricTh("ciede2000", "Median ")}${metricTh("ciede2000", "p90 ")}<th>95% CI ΔE00</th>${hasBlurred ? metricTh("blurRecovery") : ""}${hasRinging ? metricTh("ringing", "Avg ") : ""}${hasSpurious ? metricTh("spurious", "Avg ") : ""}${hasDeficit ? metricTh("deficit", "Avg ") : ""}${hasRinging || hasSpurious ? '<th title="Envelope radius / analysis grid the artifact columns were measured at. Neither is comparable across different sizes.">Scale</th>' : ""}${metricTh("ssimulacra2", "Avg ")}${metricTh("butteraugli", "Avg ")}${metricTh("dssim", "Avg ")}${metricTh("msSsim", "Avg ")}${metricTh("psnrHvsM", "Avg ")}${metricTh("psnrDb", "Avg ")}</tr>
${stats
  .map(
    (s) => `<tr>
  <td class="name"><strong>${esc(s.name)}</strong></td>
  <td${s.images < maxImages ? ' class="short" title="fewer images than the set: this format could not represent the byte budget on every image, so its means cover only the images listed"' : ""}>${s.images}${s.images < maxImages ? "*" : ""}</td>
  <td>${s.avgSize.toFixed(1)}</td>
  <td>${gradeCell(s.avgCiede, 2, 2, 5)}</td>
  <td>${gradeCell(s.medianCiede, 2, 2, 5)}</td>
  <td>${gradeCell(s.p90Ciede, 2, 2, 5)}</td>
  <td>${fmtCi(s.ciCiede, 2)}</td>
  ${
    hasBlurred
      ? `<td>${
          s.avgCiede !== null && s.avgCiedeBlurred !== null
            ? (s.avgCiede - s.avgCiedeBlurred).toFixed(2)
            : "N/A"
        }</td>\n  `
      : ""
  }${hasRinging ? `<td>${fmt(s.avgRinging, 2)}</td>\n  ` : ""}${hasSpurious ? `<td>${fmt(s.avgSpurious, 2)}</td>\n  ` : ""}${hasDeficit ? `<td>${fmt(s.avgDeficit, 2)}</td>\n  ` : ""}${hasRinging || hasSpurious ? `<td>${esc(s.artifactScale ?? "—")}</td>\n  ` : ""}<td>${fmt(s.avgSsimulacra2, 1)}</td>
  <td>${fmt(s.avgButteraugli, 2)}</td>
  <td>${gradeCell(s.avgDssim, 4, 0.1, 0.25)}</td>
  <td>${fmt(s.avgMsSsim, 4)}</td>
  <td>${fmt(s.avgPsnrHvsM, 1)}</td>
  <td>${fmt(s.avgPsnr, 1)}</td>
</tr>`,
  )
  .join("\n")}
</table></div>`;
}

/**
 * Photographic categories: the primary "natural & realistic" summary. Portrait
 * and Night are natural photographs too — they only carry their own category
 * so the report can break them out.
 */
export const PHOTO_CATEGORIES: ImageCategory[] = [
  "Natural",
  "Portrait",
  "Night",
  "Realistic",
];

/**
 * Canonical LQIP format order, shared by the HTML report and the JSON output.
 *
 * Every ChromaHash tier is listed: `main.ts` orders columns by this array and
 * appends anything absent from it, so a missing tier would silently sort after
 * the competing formats in every table.
 */
export const FORMAT_NAMES = [
  "ChromaHash t0",
  "ChromaHash t1",
  "ChromaHash t2",
  "ThumbHash",
  "BlurHash",
  "lqip-modern",
  "unpic",
];

/** Canonical language order, shared by the HTML report and the JSON output. */
export const LANGUAGES = [
  "Rust",
  "C",
  "TypeScript",
  "Kotlin",
  "Swift",
  "Go",
  "Python",
  "C#",
];

/** Full category order, used wherever the report walks every category. */
const ALL_CATEGORIES: ImageCategory[] = [
  "Natural",
  "Portrait",
  "Night",
  "Realistic",
  "Alpha (real)",
  "Graphics",
  "Dimensions",
  "Alpha",
  "Color Distribution",
  "Quantization",
  "Gamut",
  "Text/UI",
  "Illustration",
];

/**
 * The evidence tiers the report is organised around.
 *
 * The old report ran every category down one page and averaged them into a
 * single "All Images" table, so `gamut-bt2020.png` and `solid-blue.png` — which
 * exist to show the format *can* represent a case — carried the same weight as
 * a photograph. Splitting them is the point: the first two groups are evidence
 * about quality, the third is evidence about capability, and they answer
 * different questions.
 */
interface TabGroup {
  id: string;
  label: string;
  heading: string;
  lede: string;
  categories: ImageCategory[];
  /** Rendered as a warning strip above the tables. */
  banner?: string;
}

const CONTENT_TABS: TabGroup[] = [
  {
    id: "photos",
    label: "Photos",
    heading: "Photographs",
    lede: "Real photographs — landscapes, portraits, night scenes. This is the corpus a placeholder format is actually for, and the tables here are the ones to judge a format on.",
    categories: PHOTO_CATEGORIES,
  },
  {
    id: "content",
    label: "Cut-outs &amp; graphics",
    heading: "Cut-outs and graphics",
    lede: "Real content that is not photographic: transparent product cut-outs, logos and insignia, screenshots, charts and line art. Placeholder formats are tuned on photographs, so this is where that tuning gets tested against what a real pipeline also ingests.",
    categories: ["Alpha (real)", "Graphics"],
  },
  {
    id: "synthetic",
    label: "Synthetic tests",
    heading: "Synthetic capability tests",
    lede: "Generated fixtures: solid colours, gradients, extreme aspect ratios, wide-gamut swatches, noise.",
    categories: [
      "Dimensions",
      "Alpha",
      "Color Distribution",
      "Quantization",
      "Gamut",
      "Text/UI",
      "Illustration",
    ],
    banner:
      "These images demonstrate what a format <strong>can represent</strong>, not how well it works. A 1&times;100 strip and a BT.2020 swatch are correctness cases — they prove a format handles the situation at all. <strong>Do not read these tables as a quality ranking</strong>; a format can win here and be the wrong choice for real images, and the reverse. The photographs are the evidence about quality.",
  },
];

/** One image row: the original, then every format's decode at one scale. */
function imageRow(entry: ImageEntry): string {
  // One box per row, from the original's aspect ratio: every format in the
  // row is then drawn at the same scale, so a 4x4 WebP and a 100x67
  // ChromaHash t2 are compared as displayed rather than as decoded.
  const box = rowBox(entry.originalWidth, entry.originalHeight);
  return `
<div class="image-row">
  <div class="image-name">${esc(entry.name)}</div>
  <div class="image-cell">
    <div class="image-box original-wrap" style="${boxVars(box)}">
      <img class="img-hires" src="${entry.originalDataUri}" alt="Original">
      <img class="img-lores" src="${entry.loResDataUri}" alt="Encoder input">
    </div>
    <div class="label">Original<br>${entry.originalWidth}x${entry.originalHeight}px</div>
  </div>
  ${entry.formatResults
    .map((r) => {
      if (r.dataUri.startsWith("css:")) {
        // unpic's blurhashToCssGradientString() returns a bare comma-separated
        // gradient list -- the value of background-image, not a declaration --
        // so the property name is supplied here. The adapter's byte count
        // measures that list, which is what a consumer would actually ship.
        const css = r.dataUri.slice(4);
        return `<div class="image-cell">
      <div class="image-box" style="${boxVars(box)}"><div class="css-preview" style="background-image:${css}"></div></div>
      <div class="label">${esc(r.formatName)}<br>${r.decodedWidth}x${r.decodedHeight}px | ${r.encodedSizeBytes}B</div>
    </div>`;
      }
      const m = (v: number | null, d: number) =>
        v !== null ? v.toFixed(d) : "N/A";
      const ciedeStr =
        r.metrics.ciede2000 !== null
          ? ` | ΔE:${r.metrics.ciede2000.toFixed(2)}`
          : "";
      const ringStr =
        r.local.ringing !== null ? ` Ring:${r.local.ringing.toFixed(1)}` : "";
      const dssimStr = `<br>S2:${m(r.metrics.ssimulacra2, 0)} Bu:${m(r.metrics.butteraugli, 1)}${ringStr}`;
      const fit = fitInBox(r.decodedWidth, r.decodedHeight, box);
      return `<div class="image-cell">
      <div class="image-box" style="${boxVars(box)}"><img src="${r.dataUri}" alt="${esc(r.formatName)}" style="${sizeStyle(fit)}"></div>
      <div class="label">${esc(r.formatName)}<br>${r.decodedWidth}x${r.decodedHeight}px | ${r.encodedSizeBytes}B${ciedeStr}${dssimStr}</div>
    </div>`;
    })
    .join("\n  ")}
</div>`;
}

/** Slugify a category name into an anchor id. */
function catId(tabId: string, category: string): string {
  return `${tabId}-${category.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
}

/**
 * A content tab: its stats table, a jump index over the categories it holds,
 * and one collapsed gallery per category.
 *
 * The galleries are collapsed and the tables are not, deliberately: the tables
 * are the evidence, and the old report buried them under ~150 image rows in a
 * single unbroken scroll.
 */
function contentTab(
  group: TabGroup,
  entries: ImageEntry[],
  formatNames: string[],
): string {
  const mine = entries.filter((e) => group.categories.includes(e.category));
  if (mine.length === 0) return "";
  const present = group.categories.filter((c) =>
    mine.some((e) => e.category === c),
  );

  const index = present
    .map((c) => {
      const n = mine.filter((e) => e.category === c).length;
      return `<a class="jump" href="#${catId(group.id, c)}">${c} <span class="jump-n">${n}</span></a>`;
    })
    .join("");

  // What the previews are is a real source of confusion, and it changes how the
  // texture in them should be read. Each is the decode at its OWN raster —
  // often 32x21 — magnified by the browser. Blockiness there is the
  // magnification, not the format; the `Pixels / Smoothed` control switches
  // between the samples and the browser's interpolation of them, and neither is
  // a blur.
  const previewNote = `<p class="section-note">Each preview is that format's decode at its <em>own</em> resolution, scaled up to a common box — so a 32x21 decode is magnified about seven times. Blocky edges are that magnification, not the format. <strong>Pixels / Smoothed</strong> in the toolbar switches between the stored samples and the browser's interpolation of them; neither is a blur, and placeholders are usually shown blurred.</p>`;

  const galleries = present
    .map((c) => {
      const catEntries = mine.filter((e) => e.category === c);
      const note =
        c === "Gamut"
          ? `<p class="section-note">ΔE00 is scored in sRGB against the source's color-managed sRGB appearance, so the cross-format comparison stays apples-to-apples; the gamut-aware ChromaHash tiers match it while formats that ignore the source gamut look off (higher ΔE00). The <strong>Display P3</strong> row's Original and every ChromaHash preview are decoded to P3 and tagged with the P3 ICC profile: on a wide-gamut (P3) display they show the true saturated color and match each other, while the sRGB-only formats appear less saturated — ChromaHash renders correctly to the display's gamut.</p>`
          : "";
      return `<details class="gallery" id="${catId(group.id, c)}">
<summary>${c} <span class="jump-n">${catEntries.length} image${catEntries.length === 1 ? "" : "s"}</span></summary>
<div class="inner">
${previewNote}
${note}${catEntries.map(imageRow).join("\n")}
</div>
</details>`;
    })
    .join("\n");

  const perCategory = present
    .map(
      (c) => `<h4>${c}</h4>
${formatStatsTable(computeFormatStats(mine, formatNames, (e) => e.category === c))}`,
    )
    .join("\n");

  return `<h2>${group.heading}</h2>
${group.banner ? `<div class="banner"><strong>Capability, not quality.</strong> ${group.banner}</div>` : ""}
<p class="lede">${group.lede}</p>
${formatStatsTable(computeFormatStats(mine, formatNames))}
<details class="methodology">
<summary>Broken down by category</summary>
<div class="inner">
${perCategory}
</div>
</details>
<h3>Every image</h3>
<nav class="jumps">${index}</nav>
${galleries}`;
}

/**
 * The headline table: five columns, real photographs only.
 *
 * The full table has sixteen. That is the right amount for someone tuning the
 * format and far too many for someone deciding which placeholder format to use,
 * who needs to know the size, whether the colours are right, whether it looks
 * acceptable, whether it has artifacts, and whether the page will jump.
 */
function headlineTable(stats: FormatStat[]): string {
  const hasRinging = stats.some((s) => s.avgRinging !== null);
  const hasSpurious = stats.some((s) => s.avgSpurious !== null);
  const hasDeficit = stats.some((s) => s.avgDeficit !== null);
  return `<div class="table-scroll"><table class="headline">
<tr>
  <th>Format</th>
  <th>Bytes</th>
  ${metricTh("ciede2000", "Colour ")}
  ${metricTh("ssimulacra2", "Perceptual ")}
  ${hasRinging ? metricTh("ringing", "Artifacts ") : ""}
  ${hasSpurious ? metricTh("spurious", "") : ""}
  ${hasDeficit ? metricTh("deficit", "") : ""}
  ${metricTh("reflow", "Layout ")}
</tr>
${stats
  .map(
    (s) => `<tr>
  <td class="name"><strong>${esc(s.name)}</strong></td>
  <td>${s.avgSize.toFixed(0)}</td>
  <td>${gradeCell(s.avgCiede, 2, 2, 5)}</td>
  <td>${fmt(s.avgSsimulacra2, 0)}</td>
  ${hasRinging ? `<td>${fmt(s.avgRinging, 2)}</td>` : ""}
  ${hasSpurious ? `<td>${fmt(s.avgSpurious, 2)}</td>` : ""}
  ${hasDeficit ? `<td>${fmt(s.avgDeficit, 2)}</td>` : ""}
  <td>${s.aspectImages > 0 ? `${fmt(s.maxAbsReflowPx, 0)}&nbsp;px` : '<span class="na" title="This format carries no shape of its own; the dimensions must come from elsewhere.">—</span>'}</td>
</tr>`,
  )
  .join("\n")}
</table></div>`;
}

/**
 * Generate a self-contained HTML report. Images are referenced by whatever the
 * entries' image fields contain — a relative path once materialized to disk, or
 * a data URI otherwise.
 */
export function generateReport(
  entries: ImageEntry[],
  meta: ReportMeta,
  opts?: {
    formatNames?: string[];
    showImplementations?: boolean;
    /** Extra HTML injected at the top of the overview tab (the R-D section). */
    preludeHtml?: string;
  },
): string {
  // Drop columns nothing produced a result for.
  const formatNames = (opts?.formatNames ?? FORMAT_NAMES).filter((n) =>
    entries.some((e) => e.formatResults.some((r) => r.formatName === n)),
  );
  const languages = LANGUAGES;
  const showImplementations = opts?.showImplementations ?? true;

  const realEntries = entries.filter((e) => isReal(e.name));
  // Intersected with the tier, not category alone. `categorizeImage` falls
  // through to "Realistic" for any filename it does not recognise, and
  // PHOTO_CATEGORIES includes "Realistic" -- so a file under an unknown prefix
  // would count as a photograph here while `isReal` called it synthetic, and
  // the headline table and the Layout tab would silently be computed over
  // different image sets while both being labelled "Layout".
  const photoEntries = realEntries.filter((e) =>
    PHOTO_CATEGORIES.includes(e.category),
  );
  // The headline is scored on photographs alone: they are what a placeholder
  // format is for, and mixing the synthetic fixtures in is what made the old
  // summary misleading.
  const headlineStats = computeFormatStats(photoEntries, formatNames);
  const allStats = computeFormatStats(entries, formatNames);

  // Check cross-language consistency
  const harnessesSkipped = entries.every((e) => e.harnessResults.length === 0);
  const langPassFail = languages.map((lang) => {
    if (harnessesSkipped) {
      return { language: lang, pass: null as boolean | null };
    }
    // No result anywhere means the harness was never run, not that it
    // disagreed with the reference. Mirrors the JSON summary in main.ts.
    // A harness that built and then crashed produced no hash either, so it is
    // the same absent verdict rather than a mismatch. Only an observed byte
    // difference is a failure.
    const observed = entries.flatMap((e) =>
      e.harnessResults.filter((r) => r.language === lang && r.error === null),
    );
    if (observed.length === 0) {
      return { language: lang, pass: null as boolean | null };
    }
    return { language: lang, pass: observed.every((r) => r.matches) };
  });

  // `--rd` narrows the corpus to photographs, which leaves the other tabs empty.
  const contentTabs = CONTENT_TABS.map((g) => ({
    group: g,
    html: contentTab(g, entries, formatNames),
  })).filter((t) => t.html !== "");

  const layoutHtml = renderLayoutTab(
    realEntries.length > 0 ? realEntries : entries,
    computeFormatStats(
      realEntries.length > 0 ? realEntries : entries,
      formatNames,
    ),
  );

  const scoringNote = `Placeholders are judged at the size they are shown: every format's decode is upscaled to a display-resolution reference — the original capped to 512&nbsp;px on the long edge — and scored there. Both sides are composited over a white backdrop first, so transparency has a defined meaning. The seven metrics above marked <em>iqa-cli</em> are computed by <a href="https://crates.io/crates/iqa-cli" rel="noreferrer"><code>iqa-cli</code></a>; window-based ones are omitted (N/A) for images below their minimum size. The two marked <em>measured here</em> are computed by this harness — ringing deliberately samples the decode nearest-neighbour rather than reusing that upscale, because the resampler overshoots and would otherwise be credited to the format. <strong>Speed is not measured here.</strong>`;

  const tabs: { id: string; label: string; html: string }[] = [
    {
      id: "overview",
      label: "Overview",
      html: `${opts?.preludeHtml ?? ""}<h2>Which placeholder format should you use?</h2>
<p class="lede">A <strong>Low Quality Image Placeholder</strong> is a handful of bytes — usually 20 to 40 — that a page stores alongside an image and shows instantly while the real one loads. It is small enough to inline in the HTML or keep in a database column, so it costs no extra network request — and small enough that a photo library can store one per image across a catalogue of millions. It is not meant to look like the photograph; it is meant to hold the right colours in the right places, and reserve the right amount of space, until the photograph arrives.</p>
<p class="lede">This page compares several of them on the same images, at the same sizes. The table below is the short answer, over ${photoEntries.length} photograph${photoEntries.length === 1 ? "" : "s"}.</p>
${headlineTable(headlineStats)}
<p class="section-note">Lower is better in every column except <em>Perceptual</em>. <strong>Colour</strong> is the average perceptual colour error; under 2 is good, above 5 is obviously wrong. <strong>Perceptual</strong> is a modern quality score fitted to human ratings — a bigger number is better, and only the gaps between formats mean anything. <strong>Artifacts</strong> is halo and ripple; a placeholder that is just a blurred copy of the original scores 0. <strong>Invented detail</strong> is structure at frequencies the original has none at — the ripples and stripes that stay inside the local range, which Artifacts cannot see. <strong>Layout</strong> is how far the page jumps when the real image loads; a dash means the format carries no shape at all and you must supply the dimensions yourself. Every column links to what it measures.</p>
<h3>How this page is organised</h3>
<p class="section-note">The evidence is split, because not all of it answers the same question:</p>
<ul class="index">
${contentTabs
  .map(
    (t) =>
      `<li><a href="#" data-tab="${t.group.id}"><strong>${t.group.label}</strong></a> — ${t.group.lede.replace(/<[^>]+>/g, "")}</li>`,
  )
  .join("\n")}
${layoutHtml ? '<li><a href="#" data-tab="layout"><strong>Layout</strong></a> — how far the page moves when the real image replaces the placeholder. Every other metric here is blind to this.</li>' : ""}
<li><a href="#" data-tab="metrics"><strong>Metrics</strong></a> — what each number means, how to read its scale, and where it is defined.</li>
${showImplementations ? '<li><a href="#" data-tab="implementations"><strong>Cross-language</strong></a> — proof that every ChromaHash implementation produces identical bytes.</li>' : ""}
</ul>
<details class="methodology">
<summary>Everything at once — all ${entries.length} images, photographs and synthetic fixtures together</summary>
<div class="inner">
<p class="section-note">Kept for continuity with earlier reports. Prefer the per-tier tables: this one averages capability fixtures in with photographs, which is exactly what makes a mean hard to interpret.</p>
${formatStatsTable(allStats)}
</div>
</details>`,
    },
    ...contentTabs.map((t) => ({
      id: t.group.id,
      label: t.group.label,
      html: t.html,
    })),
    ...(layoutHtml
      ? [{ id: "layout", label: "Layout", html: layoutHtml }]
      : []),
    { id: "metrics", label: "Metrics", html: renderMetricsTab(scoringNote) },
    ...(showImplementations
      ? [
          {
            id: "implementations",
            label: "Cross-language",
            html: `<h2>Cross-Language Verification</h2>
<p class="lede">ChromaHash is one Rust core exposed to every other language through thin bindings, so the same input must produce byte-identical output everywhere. This tab is that check.</p>
<table>
<tr><th>Language</th><th>Status</th></tr>
${langPassFail
  .map(
    (l) =>
      `<tr><td>${l.language}</td><td class="${l.pass === null ? "" : l.pass ? "pass" : "fail"}">${l.pass === null ? "N/A" : l.pass ? "PASS" : "FAIL"}</td></tr>`,
  )
  .join("\n")}
</table>
${ALL_CATEGORIES.map((category) => {
  const catEntries = entries.filter((e) => e.category === category);
  if (catEntries.length === 0) return "";
  return `<details class="gallery">
<summary>${category} <span class="jump-n">${catEntries.length}</span></summary>
<div class="inner">
${catEntries
  .map((entry) => {
    const box = rowBox(entry.originalWidth, entry.originalHeight);
    return `
<div class="image-row">
  <div class="image-name">${esc(entry.name)}</div>
  <div class="image-cell">
    <div class="image-box original-wrap" style="${boxVars(box)}">
      <img class="img-hires" src="${entry.originalDataUri}" alt="Original">
      <img class="img-lores" src="${entry.loResDataUri}" alt="Encoder input">
    </div>
    <div class="label">Original<br>${entry.originalWidth}x${entry.originalHeight}px</div>
  </div>
  ${entry.harnessResults
    .map((r) => {
      const fit = fitInBox(r.decodedWidth, r.decodedHeight, box);
      return `<div class="image-cell">
    <div class="image-box ${r.matches ? "" : "mismatch"}" style="${boxVars(box)}">${r.dataUri ? `<img src="${r.dataUri}" alt="${r.language}" style="${sizeStyle(fit)}">` : '<div class="decode-error">Error</div>'}</div>
    <div class="label ${r.matches ? "pass" : "fail"}">${r.language}</div>
  </div>`;
    })
    .join("\n  ")}
</div>`;
  })
  .join("\n")}
</div>
</details>`;
}).join("\n")}`,
          },
        ]
      : []),
  ];

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>ChromaHash Comparison Report</title>
<style>
${PAGE_STYLE}</style>
${layoutStyles}
</head>
<body>
<h1>ChromaHash Visual Comparison Report</h1>
<p class="tagline">Comparing image placeholder formats on ${entries.length} images &middot; start at the Overview</p>
<div class="topbar"><div class="controls">
${tabs.map((t, i) => `  <button data-tab="${t.id}"${i === 0 ? ' class="active"' : ""}>${t.label}</button>`).join("\n")}
  <span class="spacer"></span>
  <button onclick="toggleTheme()">Light / Dark</button>
  <button onclick="toggleSmoothing()" title="Switch the previews between the decoded samples and the browser's interpolation of them. Neither is a blur.">Pixels / Smoothed</button>
</div></div>

${tabs
  .map(
    (t, i) =>
      `<div id="tab-${t.id}" class="tab-content${i === 0 ? " active" : ""}">
${t.html}
</div>`,
  )
  .join("\n")}

<script>
${PAGE_SCRIPT}</script>
${reportFooter(meta)}
</body>
</html>`;
}
