# chromahash

[![HAI Scale: A1 — Mostly automated](https://haiscale.amolven.com/badge/A1.svg)](https://haiscale.amolven.com/A1/)

> Modern, high-quality image placeholder representation for professional formats (LQIP)

chromahash is a multi-language library implementing a compact, high-fidelity Low Quality Image Placeholder (LQIP) format. All nine implementations are spec-compatible — identical input produces identical output across languages.

**[See it on everyday pictures](https://chromahash.justinchung.net)**, beside
ThumbHash, BlurHash and WebP, or try your own.

## Packages

| Language | Package | Registry |
| -------- | ------- | -------- |
| Rust | `chromahash` | [crates.io](https://crates.io/crates/chromahash) |
| TypeScript | `@visualcommons/chromahash` | [npm](https://www.npmjs.com/package/@visualcommons/chromahash) |
| Python | `chromahash` | [PyPI](https://pypi.org/project/chromahash/) |
| C# | `ChromaHash` | [NuGet](https://www.nuget.org/packages/ChromaHash) |
| Java / Kotlin (JVM) | `io.github.visualcommons:chromahash-jvm` | [Maven Central](https://central.sonatype.com/artifact/io.github.visualcommons/chromahash-jvm) † |
| Android | `io.github.visualcommons:chromahash-android` | [Maven Central](https://central.sonatype.com/artifact/io.github.visualcommons/chromahash-android) † |
| Go | `github.com/visualcommons/chromahash/go` | [pkg.go.dev](https://pkg.go.dev/github.com/visualcommons/chromahash/go) |
| Swift | SwiftPM (`https://github.com/visualcommons/chromahash`) | [Swift Package Index](https://swiftpackageindex.com/visualcommons/chromahash) |
| C | `chromahash-c` | [source](bindings/c) (C ABI — the FFI foundation, no registry) |

> Every package is published to its registry automatically on each tagged release — see [`RELEASING.md`](RELEASING.md).
>
> npm's first usable release is 0.7.1: its 0.7.0 is broken and deprecated (see
> [`CHANGELOG.md`](CHANGELOG.md)). † The JVM/Android artifacts moved to these
> coordinates at 0.7.1; 0.6.0 and earlier are on Maven Central under the
> pre-rename `io.github.justin13888` coordinates, which a dependency update does
> not follow.

## What it does

A ChromaHash is a 21, 32 or 108 byte string that decodes to a small, soft preview
of an image, to show while the real one loads.

| Tier | Bytes | Preview, long edge | Use it when |
|---|---|---|---|
| 0, compact | 21 | 32 px | 11 bytes per image matter more than layout |
| 1, default | 32 | 32 px | Almost always: start here |
| 2, highest | 108 (103 with transparency) | 64 px | The preview is large or prominent, and 108 bytes are affordable |

**Which tier?** All three passed the same [test](experiments/everyday/Experiment.pkl)
on 160 everyday pictures: no invented colour, ripples or wrong overall colour in
any of them. They differ in how much layout survives. The main shapes were lost in
18 of the 160 at tier 0, 6 at tier 1 and none at tier 2. At tiers 0 and 1 a small
bright or dark object spreads into its surroundings.

A preview shows colour and rough layout. Even at 108 bytes it usually won't show
what the picture is of.

- **Colour first.** It stores the mean colour and the strongest low frequencies
  in [OKLAB](https://bottosson.github.io/posts/oklab/), a perceptually uniform
  colour space.
- **The right shape.** The aspect ratio is stored to within 1.1%, from 1:16 to
  16:1. The preview itself is rounded to whole pixels.
- **Wide gamut.** It reads sRGB, Display P3, Adobe RGB, BT.2020 (PQ) and ProPhoto
  RGB, and decodes to sRGB, Display P3 or Adobe RGB.
- **Transparency** at every tier.
- **Safe to parse.** The first byte gives the length, and a hash that passes the
  checks always decodes.
- **The same bytes in every language.** One Rust core with no dependencies sits
  behind every package, and all of them are tested against the same vectors.

**How good is it?** At 108 bytes it is closer in colour to the original than a
WebP file of that size on photographs, and about level with it on graphics such as
screenshots and posters ([everyday](experiments/everyday/Experiment.pkl)). No WebP,
AVIF or JPEG file is as small as the other tiers. With much more than 110 bytes to
spend, use a small WebP or AVIF.

## Documentation

- [Format specification](spec/README.md), and [why it is this way](spec/RATIONALE.md)
- [Experiments](experiments/): the evidence, with the data
- [Testing](TESTING.md) and [releasing](RELEASING.md)
- [Decoding on Android](docs/android.md)
- Research from before 0.8, including rejected ideas, is kept at the tag
  [`archive/v0.8-research`](https://github.com/visualcommons/chromahash/tree/archive/v0.8-research)

## Setup

### Prerequisites

Install all pinned tools via [mise](https://mise.jdx.dev/):

```bash
mise install
```

mise also runs the cross-language tasks — there is no separate task runner to
install. `mise tasks` lists them.

Then install per-language dependencies:

```bash
# TypeScript
cd typescript && pnpm install

# Java/Kotlin JVM (pre-cache Gradle dependencies)
cd bindings/uniffi/jvm && ./gradlew dependencies

# Python
cd python && uv sync

# C#
cd csharp && dotnet restore
```

Install git hooks (hk comes from `mise install` above; this registers it with git):

```bash
hk install
```

## License

[MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE).
