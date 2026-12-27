/**
 * Content-pinning for the downloaded corpus.
 *
 * Both fixture sets are fetched from the network and cached under `fixtures/`.
 * Before this module they were fetched best-effort: a 404, a truncated body or
 * a silently re-encoded upstream asset just dropped an image from the run, and
 * every corpus mean shifted without a word in the log. Means over "whatever
 * downloaded" are not comparable across runs or machines, which makes every
 * number in `spec/EXPERIMENTS.md` unreproducible.
 *
 * So each fixture carries a SHA-256 of its exact bytes, verified on every load
 * — cached or freshly fetched. Any deviation is fatal.
 */

import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/** Lowercase hex SHA-256 of a buffer. */
export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** One content-pinned corpus fixture. */
export interface PinnedFixture {
  /** Absolute path of the cached file. */
  filePath: string;
  /**
   * Sources to fetch from, tried in order, when the file is not cached.
   *
   * More than one because a corpus that lives at a single URL is a corpus that
   * disappears when that host does — and one did: `picsum.photos` answered 503
   * for the whole photographic corpus, which aborted every run and every sweep
   * with it. The digest is what makes a mirror safe to trust: whichever source
   * answers, the bytes still have to be the pinned ones.
   */
  urls: readonly string[];
  /** Expected lowercase-hex SHA-256 of the file's exact bytes. */
  sha256: string;
  /** Human label used in error messages. */
  label: string;
}

/**
 * Thrown when the corpus on disk is not the corpus the constants were measured
 * on. Never caught inside this module: a shifted corpus invalidates the run.
 */
export class CorpusPinError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CorpusPinError";
  }
}

/** No source could supply a fixture: worth trying again later. */
export class CorpusFetchError extends CorpusPinError {}

/**
 * Load one pinned fixture: reuse the cache when its digest matches, otherwise
 * fetch and verify before writing. Throws on a fetch failure or a digest
 * mismatch — never returns a file whose bytes are not the pinned ones.
 *
 * @returns true when the file had to be downloaded.
 */
/**
 * User-Agent sent with every fixture fetch.
 *
 * Wikimedia — where the alpha and graphics corpora live — returns 429 to
 * clients that do not identify themselves, and its policy asks for a contact
 * URL. Node's `fetch` sends no agent by default. The repository is public and
 * the agent names nobody who runs it.
 */
export const USER_AGENT =
  "chromahash-comparison/0.8 (https://github.com/visualcommons/chromahash) node-fetch";

/** Retry schedule, in milliseconds, for a throttled or transiently failing host. */
const RETRY_DELAYS_MS = [1_000, 3_000, 8_000, 20_000];

/**
 * The longest server-supplied `Retry-After` worth waiting out. Asked to stay
 * away longer, the run fails at once and says so: retrying sooner than asked
 * keeps a throttled client throttled, and waiting would look like a hang.
 */
const MAX_RETRY_AFTER_MS = 60_000;

/** Status codes worth retrying: explicit throttling and transient server errors. */
function isRetryable(status: number): boolean {
  return status === 429 || status === 408 || status >= 500;
}

/**
 * Fetch a fixture, backing off on throttling.
 *
 * Corpora are fetched as a burst of a few dozen files from one host, which is
 * exactly the shape that trips a rate limiter. Honouring `Retry-After` and
 * backing off is the difference between a reproducible corpus and one that
 * depends on how busy the host was.
 */
async function fetchWithRetry(url: string): Promise<Buffer> {
  let lastError = "";
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, {
        redirect: "follow",
        headers: { "User-Agent": USER_AGENT },
      });
    } catch (err) {
      // A dropped connection is exactly what a retry is for. With this outside
      // the loop an HTTP 503 got five attempts and an ECONNRESET got none,
      // which inverts the purpose of the retry.
      lastError = err instanceof Error ? err.message : String(err);
      const delay = RETRY_DELAYS_MS[attempt];
      if (delay === undefined) break;
      console.warn(
        `  ${lastError} fetching ${url} — retrying in ${delay / 1000}s`,
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
      continue;
    }

    if (response.ok) {
      try {
        return Buffer.from(await response.arrayBuffer());
      } catch (err) {
        // The body can fail mid-stream; that is transient too.
        lastError = err instanceof Error ? err.message : String(err);
        const delay = RETRY_DELAYS_MS[attempt];
        if (delay === undefined) break;
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
    }

    lastError = `HTTP ${response.status} ${response.statusText}`;
    const delay = RETRY_DELAYS_MS[attempt];
    if (delay === undefined || !isRetryable(response.status)) break;

    // A server-supplied Retry-After wins over the schedule when it is longer.
    const after = Number.parseInt(
      response.headers.get("retry-after") ?? "",
      10,
    );
    if (after * 1000 > MAX_RETRY_AFTER_MS) {
      lastError += ` (asked to retry after ${after} s)`;
      break;
    }
    const waitMs = Number.isFinite(after)
      ? Math.max(delay, after * 1000)
      : delay;
    console.warn(
      `  ${lastError} fetching ${url} — retrying in ${Math.round(waitMs / 1000)}s`,
    );
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  throw new Error(lastError);
}

/**
 * A local directory to satisfy fixtures from before any network fetch, set with
 * `CHROMAHASH_CORPUS_DIR`.
 *
 * The point is an air-gapped or rate-limited run: populate a directory once,
 * point every later run at it, and the corpus never touches the network. Files
 * are matched by basename and still verified against the pin, so a stale or
 * wrong file there fails exactly as loudly as a bad download.
 */
function localCorpusDir(): string | null {
  const dir = process.env.CHROMAHASH_CORPUS_DIR;
  return dir === undefined || dir === "" ? null : dir;
}

/**
 * Minimum gap between two network fetches.
 *
 * A corpus is a few dozen files from one host, fetched back to back — the shape
 * that trips a rate limiter. Wikimedia answers a burst with
 * "Your bot is making too many requests. Please reduce your request rate", and
 * while the backoff above recovers from that, the polite thing (and the faster
 * one overall) is not to provoke it. Only applies to real fetches: a cached or
 * locally-mirrored corpus does not wait at all.
 */
const MIN_FETCH_GAP_MS = 350;
let lastFetchAt = 0;

async function pace(): Promise<void> {
  const wait = lastFetchAt + MIN_FETCH_GAP_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastFetchAt = Date.now();
}

/** Try every source in order; the digest is what makes a mirror safe. */
async function fetchFromAny(
  urls: readonly string[],
  label: string,
): Promise<Buffer> {
  const failures: string[] = [];
  for (const url of urls) {
    try {
      await pace();
      return await fetchWithRetry(url);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      failures.push(`  ${url}: ${reason}`);
      if (url !== urls[urls.length - 1]) {
        console.warn(`  ${label}: ${reason} — trying the next source`);
      }
    }
  }
  throw new CorpusFetchError(
    [
      `corpus fixture ${label} could not be fetched from any of its ${urls.length} source(s):`,
      ...failures,
      "  Refusing to continue with a partial corpus — every reported mean would shift.",
      "  Set CHROMAHASH_CORPUS_DIR to a directory holding the pinned files to run offline.",
    ].join("\n"),
  );
}

export async function ensurePinnedFixture(
  fixture: PinnedFixture,
): Promise<boolean> {
  const { filePath, urls, label } = fixture;
  const want = fixture.sha256.toLowerCase();

  let cached: Buffer | null = null;
  try {
    cached = await fs.readFile(filePath);
  } catch {
    cached = null;
  }

  if (cached !== null) {
    const got = sha256(cached);
    if (got === want) return false;
    throw new CorpusPinError(
      [
        `corpus fixture ${label} does not match its pin.`,
        `  file:     ${filePath}`,
        `  expected: ${want}`,
        `  actual:   ${got}`,
        "  The cached bytes are not the ones the corpus statistics were measured on.",
        "  Delete the file to re-fetch, or — if upstream genuinely changed — update the",
        "  pinned digest in the corresponding src/*-images.ts deliberately",
        "  and re-measure every affected sweep.",
      ].join("\n"),
    );
  }

  // A local mirror wins over the network, but not over the pin.
  const localDir = localCorpusDir();
  if (localDir !== null) {
    const candidate = path.join(localDir, path.basename(filePath));
    let local: Buffer | null = null;
    try {
      local = await fs.readFile(candidate);
    } catch {
      local = null;
    }
    if (local !== null) {
      const got = sha256(local);
      if (got !== want) {
        throw new CorpusPinError(
          [
            `corpus fixture ${label} in CHROMAHASH_CORPUS_DIR does not match its pin.`,
            `  file:     ${candidate}`,
            `  expected: ${want}`,
            `  actual:   ${got}`,
          ].join("\n"),
        );
      }
      await fs.writeFile(filePath, local);
      return true;
    }
  }

  const body = await fetchFromAny(urls, label);

  const got = sha256(body);
  if (got !== want) {
    throw new CorpusPinError(
      [
        `corpus fixture ${label} does not match its pin after download.`,
        `  expected: ${want}`,
        `  actual:   ${got}`,
        "  Upstream served different bytes. Update the pin deliberately and re-measure;",
        "  do not silently score against a different image.",
      ].join("\n"),
    );
  }

  await fs.writeFile(filePath, body);
  return true;
}

/** Fetch one URL, waiting exactly as long as the host asks. */
export async function politeFetch(url: string): Promise<Buffer> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(url, {
      headers: { "User-Agent": USER_AGENT },
    });
    const body = Buffer.from(await response.arrayBuffer());
    if (response.ok) return body;
    if (response.status !== 429 && response.status < 500) {
      throw new Error(`HTTP ${response.status} for ${url}`);
    }
    const wait = Number(response.headers.get("retry-after")) || 60;
    console.log(`HTTP ${response.status}: waiting ${wait} s as asked`);
    await new Promise((resolve) => setTimeout(resolve, (wait + 5) * 1000));
  }
  throw new Error(`still refused after waiting: ${url}`);
}
