import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { type PinSet, ensurePins, isReal, pinPath, pins } from "./corpus.ts";

const SETS: PinSet[] = ["photo", "kodak", "graphic", "alpha"];

test("every pin names its source, author, licence and digest", () => {
  for (const set of SETS) {
    for (const p of pins(set)) {
      assert.match(p.sha256, /^[0-9a-f]{64}$/, p.label);
      for (const field of [p.url, p.source]) assert.match(field, /^https:/);
      assert.ok(p.author !== "" && p.licence !== "", p.label);
      assert.match(path.extname(p.url), /^\.(png|jpe?g)$/i, p.label);
    }
  }
});

test("every pinned picture has its own file and digest, and counts as real", () => {
  const all = SETS.flatMap((s) => pins(s).map((p) => ({ s, p })));
  assert.equal(new Set(all.map(({ s, p }) => pinPath(s, p))).size, all.length);
  assert.equal(new Set(all.map(({ p }) => p.sha256)).size, all.length);
  assert.ok(all.every(({ p }) => isReal(p.label)));
  assert.equal(isReal("gamut-p3"), false);
});

test("asking for an unknown picture fails before anything is fetched", async () => {
  await assert.rejects(ensurePins("photo", ["nope"]), /no such picture.*nope/);
});
