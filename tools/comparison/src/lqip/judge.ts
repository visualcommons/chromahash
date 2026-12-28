/**
 * Apply the large-tiers criteria to committed scores.
 *
 *   node dist/lqip/judge.js SCORES.json [SCORES.json ...]
 *
 * Each file is one corpus and is judged alone, so a gain on one kind of picture
 * cannot hide a loss on another.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { bootstrapCI } from "../stats.ts";
import { BLUR_EDGES, type ImageScores, type Scores } from "./score.ts";

export interface Comparison {
  mean: number;
  interval: [number, number];
}

/** One 8-bit level: a smaller difference in false structure cannot be shown. */
export const MARGIN = 1;

export interface ArmReport {
  arm: string;
  rival: string;
  images: number;
  bytes: number;
  rivalBytes: number;
  /** Arm minus rival; negative favours the arm. One entry per blur edge. */
  blurred: Comparison[];
  falseStructure: Comparison;
  /** Better colour and layout at 32 px, and no worse at 16 or 64 px. */
  winsOnColour: boolean;
  /** False structure not shown to exceed the rival's by {@link MARGIN}. */
  staysClean: boolean;
  /** Pictures whose removal alone turns either answer. */
  decidedBy: string[];
  /** The 32 px comparison if the rival must use one size for every picture. */
  fixed: { edge: number; at32: Comparison } | null;
  /** Long edge of the lossless thumbnail that is as good at 64 px. */
  equivalentEdge: number;
}

const mean = (xs: readonly number[]) =>
  xs.reduce((a, b) => a + b, 0) / xs.length;

function compare(differences: number[]): Comparison {
  return { mean: mean(differences), interval: bootstrapCI(differences) };
}

interface Pair {
  image: string;
  arm: Scores;
  rival: Scores;
}

function answers(pairs: readonly Pair[]) {
  const blurred = BLUR_EDGES.map((_, i) =>
    compare(
      pairs.map((p) => (p.arm.blurred[i] ?? 0) - (p.rival.blurred[i] ?? 0)),
    ),
  );
  const falseStructure = compare(
    pairs.map((p) => p.arm.falseStructure - p.rival.falseStructure),
  );
  const winsOnColour = blurred.every((c, i) =>
    BLUR_EDGES[i] === 32 ? c.interval[1] < 0 : c.interval[0] <= 0,
  );
  return {
    blurred,
    falseStructure,
    winsOnColour,
    staysClean: falseStructure.interval[0] <= MARGIN,
  };
}

/** Size of the lossless thumbnail whose 64 px score matches `target`. */
function equivalentEdge(
  corpus: readonly ImageScores[],
  target: number,
): number {
  const at64 = BLUR_EDGES.indexOf(64);
  const edges = Object.keys(corpus[0]?.ideal ?? {})
    .map(Number)
    .sort((a, b) => a - b);
  let previous: { edge: number; score: number } | null = null;
  for (const edge of edges) {
    const score = mean(corpus.map((s) => s.ideal[edge]?.[at64] ?? 0));
    if (score <= target) {
      if (previous === null) return edge;
      const t = (previous.score - target) / (previous.score - score);
      return previous.edge + t * (edge - previous.edge);
    }
    previous = { edge, score };
  }
  return edges.at(-1) ?? 0;
}

function againstFixedSize(
  corpus: readonly ImageScores[],
  arm: string,
  rival: string,
): ArmReport["fixed"] {
  const at32 = BLUR_EDGES.indexOf(32);
  const sizes = Object.keys(corpus[0]?.fixedSize[rival] ?? {})
    .map((edge) => ({
      edge: Number(edge),
      scores: corpus.map((s) => s.fixedSize[rival]?.[edge]?.[at32]),
    }))
    .filter((s) => s.scores.every((x) => x !== undefined))
    .map((s) => ({ edge: s.edge, scores: s.scores as number[] }))
    .sort((a, b) => mean(a.scores) - mean(b.scores));
  const best = sizes[0];
  if (!best) return null;
  const at32Difference = corpus.map(
    (s, i) => (s.scores[arm]?.blurred[at32] ?? 0) - (best.scores[i] ?? 0),
  );
  return { edge: best.edge, at32: compare(at32Difference) };
}

/** Whether some codec fits the arm's size on every picture. */
export function hasRival(corpus: readonly ImageScores[], arm: string): boolean {
  return Object.keys(corpus[0]?.scores ?? {}).some(
    (k) => k.endsWith(`<= ${arm}`) && corpus.every((s) => s.scores[k] !== null),
  );
}

export function judge(corpus: readonly ImageScores[], arm: string): ArmReport {
  const tier = arm.split(",")[0] ?? arm;
  const rivals = Object.keys(corpus[0]?.scores ?? {}).filter((k) =>
    k.endsWith(`<= ${tier}`),
  );
  const pairsWith = (rival: string): Pair[] =>
    corpus.flatMap((s) => {
      const a = s.scores[arm];
      const b = s.scores[rival];
      return a && b ? [{ image: s.image, arm: a, rival: b }] : [];
    });
  // The strongest rival is the codec with the best 32 px score of those that
  // fit the budget on every picture.
  const at32 = BLUR_EDGES.indexOf(32);
  const ranked = rivals
    .map((rival) => ({ rival, pairs: pairsWith(rival) }))
    .filter((r) => r.pairs.length === corpus.length)
    .sort(
      (a, b) =>
        mean(a.pairs.map((p) => p.rival.blurred[at32] ?? 0)) -
        mean(b.pairs.map((p) => p.rival.blurred[at32] ?? 0)),
    );
  const best = ranked[0];
  if (!best) throw new Error(`no codec fits ${arm}'s size on every picture`);
  const { rival, pairs } = best;
  const all = answers(pairs);
  const decidedBy = pairs
    .filter((_, i) => {
      const without = answers(pairs.filter((_, j) => j !== i));
      return (
        without.winsOnColour !== all.winsOnColour ||
        without.staysClean !== all.staysClean
      );
    })
    .map((p) => p.image);
  const at64 = BLUR_EDGES.indexOf(64);
  return {
    arm,
    rival,
    images: pairs.length,
    bytes: mean(pairs.map((p) => p.arm.bytes)),
    rivalBytes: mean(pairs.map((p) => p.rival.bytes)),
    ...all,
    decidedBy,
    fixed: againstFixedSize(corpus, arm, rival),
    equivalentEdge: equivalentEdge(
      corpus,
      mean(pairs.map((p) => p.arm.blurred[at64] ?? 0)),
    ),
  };
}

function show(c: Comparison): string {
  const f = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;
  return `${f(c.mean)} [${f(c.interval[0])}, ${f(c.interval[1])}]`;
}

if (process.argv[1] === import.meta.filename) {
  for (const file of process.argv.slice(2)) {
    const corpus = JSON.parse(readFileSync(file, "utf8")) as ImageScores[];
    console.log(
      `\n${path.basename(file)}: ${corpus.length} pictures (differences are ours minus theirs; lower is better)`,
    );
    const arms = Object.keys(corpus[0]?.scores ?? {}).filter(
      (k) => !k.includes("<="),
    );
    for (const arm of arms) {
      if (!hasRival(corpus, arm)) {
        console.log(`${arm}: no codec makes a file this small`);
        continue;
      }
      const r = judge(corpus, arm);
      const [e16, e32, e64] = r.blurred as [Comparison, Comparison, Comparison];
      console.log(
        `${arm} (${r.bytes.toFixed(0)} B) against ${r.rival.split(" <= ")[0]} (${r.rivalBytes.toFixed(0)} B)`,
      );
      console.log(
        `  colour at 16 px ${show(e16)}, 32 px ${show(e32)}, 64 px ${show(e64)}  ${r.winsOnColour ? "WINS" : "does not win"}`,
      );
      console.log(
        `  false structure ${show(r.falseStructure)}  ${r.staysClean ? "clean" : "MORE THAN RIVAL"}`,
      );
      if (r.fixed) {
        console.log(
          `  colour at 32 px if every rival is ${r.fixed.edge} px: ${show(r.fixed.at32)}`,
        );
      }
      console.log(
        `  as good as a lossless ${r.equivalentEdge.toFixed(0)} px thumbnail; decided by one picture: ${r.decidedBy.length === 0 ? "no" : r.decidedBy.join(", ")}`,
      );
    }
  }
}
