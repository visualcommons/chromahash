/** How to install and call ChromaHash in each language. */

import { VERSION } from "./project.ts";

const PRE = VERSION.includes("-");
/** PyPI writes 0.8.0-rc1 as 0.8.0rc1. */
const PYPI = VERSION.replace(/-rc\.?(\d+)$/, "rc$1");

export interface Language {
  id: string;
  name: string;
  install: string;
  use: string;
}

export const languages: Language[] = [
  {
    id: "typescript",
    name: "TypeScript",
    install: `npm install @visualcommons/chromahash${PRE ? `@${VERSION}` : ""}`,
    use: `import { ChromaHash, init } from "@visualcommons/chromahash";

await init(); // in Node, pass it the .wasm file's bytes
const { hash } = ChromaHash.encode(width, height, rgba, "sRGB");

// Later, in the page. This import needs no WebAssembly.
import { decode } from "@visualcommons/chromahash/decode";
const preview = decode(hash);`,
  },
  {
    id: "python",
    name: "Python",
    install: `pip install chromahash==${PYPI}`,
    use: `from chromahash import ChromaHash, Gamut

data = ChromaHash.encode(width, height, rgba, Gamut.SRGB).as_bytes()
w, h, pixels = ChromaHash.from_bytes(data).decode()`,
  },
  {
    id: "rust",
    name: "Rust",
    install: `cargo add chromahash@${PRE ? "=" : ""}${VERSION}`,
    use: `use chromahash::{ChromaHash, Gamut};

let hash = ChromaHash::encode(width, height, &rgba, Gamut::Srgb);
let (w, h, pixels) = ChromaHash::from_bytes(hash.as_bytes())?.decode();`,
  },
  {
    id: "go",
    name: "Go",
    install: `go get github.com/visualcommons/chromahash/go@v${VERSION}`,
    use: `hash := chromahash.Encode(width, height, rgba, chromahash.GamutSRGB)

decoded, err := chromahash.FromBytes(hash.Hash)
if err != nil {
    return err
}
w, h, pixels := decoded.Decode()`,
  },
  {
    id: "swift",
    name: "Swift",
    install: `.package(url: "https://github.com/visualcommons/chromahash", exact: "${VERSION}")`,
    use: `import ChromaHash

let hash = try ChromaHash.encode(
  width: width, height: height, rgba: rgba, gamut: .sRGB)
let preview = try ChromaHash.fromBytes(hash.hash).decode()`,
  },
  {
    id: "kotlin",
    name: "Kotlin and Java",
    install: `implementation("io.github.visualcommons:chromahash-jvm:${VERSION}")
implementation("io.github.visualcommons:chromahash-android:${VERSION}") // on Android`,
    use: `import io.chromahash.ffi.ChromaHash
import io.chromahash.ffi.Gamut

val hash = ChromaHash.encode(width.toUInt(), height.toUInt(), rgba, Gamut.SRGB)
val (w, h, pixels) = ChromaHash.fromBytes(hash.asBytes()).decode()`,
  },
  {
    id: "csharp",
    name: "C#",
    install: `dotnet add package ChromaHash --version ${VERSION}`,
    use: `using ChromaHash;

var hash = ChromaHash.ChromaHash.Encode(width, height, rgba, Gamut.Srgb);
var (w, h, pixels) = ChromaHash.ChromaHash.FromBytes(hash.AsBytes()).Decode();`,
  },
];
