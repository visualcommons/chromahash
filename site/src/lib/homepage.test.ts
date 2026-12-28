/** The hand-made lists agree with the pictures that were generated. */

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import excluded from "../data/excluded.json" with { type: "json" };
import home from "../data/homepage.json" with { type: "json" };
import { FORMATS, type Format, drawn, picture, pictures } from "./pictures.ts";

const file = (name: string) =>
  existsSync(new URL(`../../public/pictures/${name}`, import.meta.url));

test("every drawn picture is shown or excluded", () => {
  assert.equal(pictures.length + excluded.length, drawn);
  for (const { id } of excluded) {
    assert.ok(!pictures.some((p) => p.id === id), `${id} is excluded`);
  }
});

test("every picture has its credit, its file and its placeholders", () => {
  for (const p of pictures) {
    assert.ok(p.author !== "" && p.licence !== "", `${p.id}: no credit`);
    assert.match(p.source, /^https:\/\/commons\.wikimedia\.org\//);
    assert.ok(file(`${p.id}.webp`), `${p.id}: no picture`);
    for (const format of Object.keys(FORMATS) as Format[]) {
      assert.ok(p.placeholders[format], `${p.id}: no ${format}`);
      assert.ok(file(`${p.id}-${format}.png`), `${p.id}: no ${format} file`);
    }
  }
});

test("the homepage names only pictures that are shown", () => {
  const ids = [
    ...home.library,
    ...home.colours.map((c) => c.id),
    ...home.shapes.map((c) => c.id),
    ...home.larger.map((c) => c.id),
    ...home.weak.map((c) => c.id),
    ...home.try.map((c) => c.id),
    home.sizes.id,
  ];
  for (const id of ids) assert.ok(picture(id));
});
