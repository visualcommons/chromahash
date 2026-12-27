/**
 * Time encoding, decoding and batches in every language.
 *
 *   node dist/bench.js [--smoke] [--force] [--out FILE] [--only NAME,...]
 *
 * Each language's own command line tool times itself, so starting a process is
 * never counted. A cell is one operation in one language. It is measured in
 * several processes spread over the whole run, and its figure is the median of
 * each process's fastest block. A busy machine makes figures meaningless, so
 * the run refuses to start on one unless `--force` is given. `--smoke` checks
 * that every tool answers, and its figures mean nothing.
 */

import {
  type SpawnSyncReturns,
  execFileSync,
  spawnSync,
} from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { median } from "./stats.ts";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const TIERS = [0, 1, 2];
const BATCH = 256;

interface Language {
  name: string;
  command: string[];
  cwd?: string;
  /** Runs on a virtual machine that must warm up before it is fast. */
  managed?: boolean;
  /** Only the operations named; all of them when absent. */
  only?: Operation[];
}

type Operation = "encode" | "decode" | "batch";

const at = (...parts: string[]) => path.join(ROOT, ...parts);

const LANGUAGES: Language[] = [
  { name: "Rust", command: [at("rust/target/release/examples/encode_stdin")] },
  {
    name: "Rust without SIMD",
    command: [at("rust/target/scalar/release/examples/encode_stdin")],
  },
  { name: "Go", command: [at("go/encode-stdin")] },
  { name: "Swift", command: [at(".build/release/ChromaHashCLI")] },
  {
    name: "Kotlin",
    command: [
      at("bindings/uniffi/jvm/build/install/chromahash-jvm/bin/chromahash-jvm"),
    ],
    managed: true,
  },
  {
    name: "C#",
    command: [
      "dotnet",
      "exec",
      at("csharp/src/Chromahash.Cli/bin/Release/net9.0/Chromahash.Cli.dll"),
    ],
    managed: true,
  },
  {
    name: "Python",
    command: ["uv", "run", "python", "-m", "chromahash.encode_stdin"],
    cwd: at("python"),
    managed: true,
  },
  {
    name: "TypeScript",
    command: ["node", at("typescript/dist/encode-stdin.js")],
    managed: true,
  },
  {
    // The decoder that needs no WebAssembly.
    name: "TypeScript decoder",
    command: ["node", at("typescript/dist/decode-stdin.js")],
    managed: true,
    only: ["decode"],
  },
];

interface Cell {
  language: Language;
  operation: Operation;
  tier: number;
  /** Side of the square source, in pixels. */
  size: number;
  threads?: number;
}

function cellsOf(language: Language): Cell[] {
  const cells: Cell[] = TIERS.flatMap((tier) => [
    { language, operation: "encode", tier, size: 100 },
    { language, operation: "decode", tier, size: 100 },
  ]);
  if (language.name.startsWith("Rust")) {
    for (const size of [512, 2048]) {
      cells.push({ language, operation: "encode", tier: 1, size });
    }
  }
  cells.push({ language, operation: "batch", tier: 1, size: 100, threads: 1 });
  cells.push({ language, operation: "batch", tier: 1, size: 100 });
  return cells.filter((c) => language.only?.includes(c.operation) ?? true);
}

/** Noise: it fills every coefficient, so no search ends early. */
function picture(size: number): Buffer {
  const rgba = Buffer.alloc(size * size * 4, 255);
  let state = 1;
  for (let i = 0; i < rgba.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    if (i % 4 !== 3) rgba[i] = state >>> 24;
  }
  return rgba;
}

function run(
  { command, cwd }: Language,
  args: string[],
  env: Record<string, string>,
  input?: Buffer,
): SpawnSyncReturns<Buffer> {
  const [program = "", ...first] = command;
  return spawnSync(program, [...first, ...args], {
    cwd: cwd ?? ROOT,
    input,
    env: { ...process.env, ...env },
    timeout: 10 * 60_000,
  });
}

/** Nanoseconds per operation, one entry per timed block. */
function time(
  cell: Cell,
  hash: Buffer,
  iterations: number,
  blocks: number,
  warmupMs: number,
): number[] {
  const { operation, size, tier, threads } = cell;
  const source = [String(size), String(size), "srgb"];
  const args = {
    encode: ["bench-encode", ...source, String(iterations)],
    decode: ["bench-decode", String(iterations)],
    batch: ["bench-batch", ...source, String(BATCH)],
  }[operation];
  const env = {
    CHROMAHASH_TIER: String(tier),
    CHROMAHASH_BENCH_REPS: String(blocks),
    CHROMAHASH_BENCH_WARMUP_MS: String(warmupMs),
    CHROMAHASH_BATCH_THREADS: String(threads ?? 0),
  };
  const input = operation === "decode" ? hash : picture(size);
  const done = run(cell.language, args, env, input);
  const out = String(done.stdout ?? "").trim();
  const times = out.split("\n").map(Number);
  if (
    done.status !== 0 ||
    times.length !== blocks ||
    !times.every((t) => t > 0)
  ) {
    throw new Error(
      `${label(cell)}: ${done.error?.message ?? String(done.stderr)}`,
    );
  }
  return times.map((t) => (operation === "batch" ? t / BATCH : t));
}

function label({ language, operation, tier, size, threads }: Cell): string {
  const where =
    operation === "batch"
      ? `, ${threads === 1 ? "one thread" : "all threads"}`
      : "";
  return `${language.name}: ${operation} tier ${tier}, ${size} px${where}`;
}

/** How many iterations fill one block, judged after warming up. */
function iterationsFor(cell: Cell, hash: Buffer, warmupMs: number): number {
  if (cell.operation === "batch") return 1;
  const BLOCK_NS = 200e6;
  const [pilot = 1] = time(cell, hash, 5, 1, warmupMs);
  return Math.max(1, Math.ceil(BLOCK_NS / pilot));
}

const { values } = parseArgs({
  options: {
    smoke: { type: "boolean", default: false },
    force: { type: "boolean", default: false },
    only: { type: "string" },
    out: { type: "string" },
  },
});
const { smoke } = values;
const processes = smoke ? 1 : 5;
const blocks = smoke ? 1 : 7;

const loadAtStart = os.loadavg();
const limit = Math.max(1, os.availableParallelism() / 8);
if (!smoke && !values.force && (loadAtStart[0] ?? 0) > limit) {
  throw new Error(
    `the machine is busy: load ${loadAtStart[0]?.toFixed(1)}, limit ${limit}. Wait, or pass --force`,
  );
}

const wanted = values.only?.split(",");
const languages = LANGUAGES.filter((l) => wanted?.includes(l.name) ?? true);
const present = languages.filter((l) => {
  const program = l.command.findLast((c) => c.startsWith(ROOT)) ?? ROOT;
  const ok = existsSync(program) && run(l, ["bench-info"], {}).status === 0;
  if (!ok) console.warn(`${l.name}: not built, or it does not run here`);
  return ok;
});
if (present.length === 0) throw new Error("nothing to time: build first");

const rust = LANGUAGES[0] as Language;
const hashes = new Map<number, Buffer>();
for (const tier of TIERS) {
  const env = { CHROMAHASH_TIER: String(tier) };
  const done = run(rust, ["encode", "100", "100", "srgb"], env, picture(100));
  if (done.status !== 0) throw new Error(`Rust: ${done.stderr}`);
  hashes.set(tier, done.stdout);
}

const cells = present.flatMap(cellsOf).map((cell) => {
  const hash = hashes.get(cell.tier) as Buffer;
  const warmupMs = smoke ? 0 : cell.language.managed ? 2000 : 300;
  const iterations = smoke ? 1 : iterationsFor(cell, hash, warmupMs);
  return { cell, hash, warmupMs, iterations, fastest: [] as number[] };
});
// Every cell once per round, so a slow spell touches all of them alike.
for (let round = 1; round <= processes; round++) {
  for (const c of cells) {
    const { cell, hash, iterations, warmupMs } = c;
    c.fastest.push(Math.min(...time(cell, hash, iterations, blocks, warmupMs)));
  }
  console.error(`round ${round} of ${processes} done`);
}

const results = cells.map(({ cell, fastest }) => ({
  language: cell.language.name,
  operation: cell.operation,
  tier: cell.tier,
  size: cell.size,
  ...(cell.operation === "batch" ? { threads: cell.threads ?? "all" } : {}),
  ns: median(fastest),
  lowest: Math.min(...fastest),
  highest: Math.max(...fastest),
}));
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
const report = {
  meaningful: !smoke && !values.force,
  commit: git("rev-parse", "HEAD"),
  uncommittedChanges: git("status", "--porcelain") !== "",
  host: {
    cpu: os.cpus()[0]?.model,
    threads: os.availableParallelism(),
    os: `${os.platform()} ${os.arch()}`,
    loadAtStart,
    loadAtEnd: os.loadavg(),
  },
  processes,
  blocks,
  results,
};
const out = path.resolve(
  values.out ?? at("tools/comparison/output/benchmark.json"),
);
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);

for (const [i, { cell }] of cells.entries()) {
  const r = results[i];
  if (r === undefined) continue;
  const spread = ((r.highest - r.lowest) / r.ns) * 100;
  // Processes that disagree by more than a tenth are measuring the machine.
  const unsteady = !smoke && spread > 10 ? "  UNSTEADY" : "";
  console.log(
    `${label(cell).padEnd(58)} ${(r.ns / 1000).toFixed(1).padStart(9)} µs  ±${spread.toFixed(0)}%${unsteady}`,
  );
}
if (smoke) console.log("smoke test only: these figures mean nothing");
console.log(`written to ${out}`);
