import { readFileSync } from "node:fs";
import path from "node:path";

export const REPO = "https://github.com/visualcommons/chromahash";

// Astro runs from the package's own folder, and moves this module when it builds.
const manifest = readFileSync(path.resolve("../rust/Cargo.toml"), "utf8");

/** The version of the encoder that made every placeholder on the site. */
export const VERSION = /^version = "(.+)"/m.exec(manifest)?.[1] ?? "";
if (VERSION === "") throw new Error("rust/Cargo.toml has no version");
