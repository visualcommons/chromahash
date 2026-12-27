/**
 * Fetch the photographs the CI gates and the report score, waiting out a host
 * that throttles. Every file is kept as it arrives, so a run that gives up
 * leaves the next one less to fetch.
 *
 *   node dist/fetch-corpus.js [MINUTES]    give up after MINUTES (default 25)
 */

import { CorpusFetchError } from "./corpus-pin.ts";
import { ensureHoldoutImages } from "./holdout-images.ts";
import { ensureNaturalImages } from "./natural-images.ts";

/** Wikimedia's throttle window for full-size files is about ten minutes. */
const PAUSE_SECONDS = 90;

const deadline = Date.now() + Number(process.argv[2] ?? 25) * 60_000;
for (;;) {
  try {
    await ensureNaturalImages();
    await ensureHoldoutImages();
    break;
  } catch (err) {
    // A digest mismatch is not a busy host: waiting would not mend it.
    if (!(err instanceof CorpusFetchError)) throw err;
    if (Date.now() + PAUSE_SECONDS * 1000 > deadline) throw err;
    console.warn(`${err.message}\nTrying again in ${PAUSE_SECONDS} s`);
    await new Promise((r) => setTimeout(r, PAUSE_SECONDS * 1000));
  }
}
console.log("corpus complete");
