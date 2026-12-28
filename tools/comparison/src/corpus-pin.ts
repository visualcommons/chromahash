/**
 * Downloads that are checked against a recorded SHA-256, politely.
 *
 * A fixture whose bytes are not the pinned ones stops the run: a mean over
 * whatever happened to download can't be compared with any other run.
 */

import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export interface PinnedFixture {
  /** Where the file is kept. */
  filePath: string;
  url: string;
  /** SHA-256 of the file's exact bytes, in lowercase hex. */
  sha256: string;
  /** Name used in error messages. */
  label: string;
}

/** A fixture's bytes are not the pinned ones. Never worth retrying. */
export class CorpusPinError extends Error {}

/** A host did not supply a fixture. Worth trying again later. */
export class CorpusFetchError extends Error {}

/**
 * Wikimedia refuses clients that do not say what they are, and asks for a way
 * to reach them: the public repository, and nothing about whoever runs it.
 */
const USER_AGENT =
  "chromahash-comparison/0.8 (https://github.com/visualcommons/chromahash)";

/** Waits before each retry, in seconds, when the host does not name one. */
const RETRY_SECONDS = [1, 3, 8, 20];
/** Least time between two requests, so a burst does not trip a rate limit. */
const GAP_MS = 350;
let lastRequest = 0;

const isTransient = (status: number) =>
  status === 408 || status === 429 || status >= 500;

/**
 * Fetch one URL, retrying what may pass and waiting as long as the host asks.
 * A host that asks for more than `patience` seconds is reported at once.
 */
export async function politeFetch(
  url: string,
  patience = Number.POSITIVE_INFINITY,
): Promise<Buffer> {
  let problem = "";
  for (const fallback of [...RETRY_SECONDS, null]) {
    await sleep(Math.max(0, lastRequest + GAP_MS - Date.now()));
    lastRequest = Date.now();
    let wait = fallback;
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": USER_AGENT },
      });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
      problem = `HTTP ${response.status}`;
      if (!isTransient(response.status)) break;
      const asked = Number(response.headers.get("retry-after")) || 0;
      if (asked > patience) {
        problem += `, asked to wait ${asked} s`;
        break;
      }
      if (wait !== null) wait = Math.max(wait, asked);
    } catch (err) {
      // A dropped connection.
      problem = err instanceof Error ? err.message : String(err);
    }
    if (wait === null) break;
    console.warn(`${problem} for ${url}: trying again in ${wait} s`);
    await sleep(wait * 1000);
  }
  throw new CorpusFetchError(`${problem} for ${url}`);
}

/** Stop unless `bytes` are the pinned ones. */
function check(fixture: PinnedFixture, bytes: Uint8Array, from: string): void {
  const got = sha256(bytes);
  if (got === fixture.sha256) return;
  throw new CorpusPinError(
    `${fixture.label}: ${from} has SHA-256 ${got}, expected ${fixture.sha256}`,
  );
}

const readIfPresent = (file: string): Promise<Buffer | null> =>
  fs.readFile(file).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });

/**
 * Make sure a fixture is in place with the pinned bytes. `CHROMAHASH_CORPUS_DIR`
 * may name a folder to copy it from, for runs without a network.
 */
export async function ensurePinnedFixture(
  fixture: PinnedFixture,
): Promise<void> {
  const { filePath, url } = fixture;
  const kept = await readIfPresent(filePath);
  if (kept !== null) {
    check(fixture, kept, filePath);
    return;
  }
  const mirror = process.env.CHROMAHASH_CORPUS_DIR;
  const local = mirror ? path.join(mirror, path.basename(filePath)) : null;
  const copied = local === null ? null : await readIfPresent(local);
  const bytes = copied ?? (await politeFetch(url, 60));
  check(fixture, bytes, copied === null ? url : (local ?? url));
  await fs.writeFile(filePath, bytes);
}
