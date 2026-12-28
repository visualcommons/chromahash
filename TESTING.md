# Testing

`mise run <task>` runs everything here. `mise tasks` lists the tasks, and
[README.md](README.md) covers the setup.

## Commands

| When | Command |
|---|---|
| After any change | `mise run test` |
| Before pushing | `mise run verify`, which runs every check, build and test |
| After changing the encoder | `mise run rd:gate` |
| After changing SIMD code | `mise run test:simd:diff`, `test:simd:emulated` |
| After changing the core | `mise run mutants:rust:diff` |
| After changing the parser or the C API | `mise run fuzz:rust`, `fuzz:c` (needs nightly) |
| To measure speed, on a quiet machine | `mise run benchmark:session` |

`mise run test` runs the core and every binding against the same vectors. Swift
needs macOS, so elsewhere its tests are skipped with a message and only
`ci-swift.yml` runs them.

## The golden vectors

`spec/test-vectors/` is what makes the languages agree. Its
[README](spec/test-vectors/README.md) describes each file. The Rust core
generates the vectors, and `spec/validate.py` checks them against
`spec/reference.py`, an independent Python implementation of the specification.

To regenerate them after an intended change:

```sh
cargo test --manifest-path rust/Cargo.toml -- --ignored generate_test_vectors --nocapture
python3 spec/validate.py
mise run test
```

**A changed vector is a format change, not a test update.** Say in the commit
what changed the bytes.

`decode_to`, which renders to a gamut other than sRGB, has no shared vector.
Rust tests it, and TypeScript compares its two decoders. The other languages
don't check its pixels.

## What each layer proves

| Layer | Where | What it catches |
|---|---|---|
| Unit tests | `rust/src` | A wrong step: rounding, packing, selection, colour |
| Golden vectors | every language | Any change to a hash or a pixel |
| Property tests | `rust/tests/properties.rs` | Broken promises on random input, such as a hash that validates but does not decode |
| SIMD differential tests | `rust/src/simd/mod.rs` | A vector path that differs from the scalar one |
| Fuzzing | `rust/fuzz`, `bindings/c/fuzz` | Panics and out-of-bounds reads on hostile input |
| Mutation tests | `rust/src` | Code the tests run but do not check |
| Quality gate | `tools/comparison` | An encoder change that makes pictures worse |

Outputs are compared exactly. Where a property test needs a tolerance, it is a
measured worst case. If one fails, find out what moved it before widening it.

### SIMD

`mise run test` covers the scalar path and the one this machine selects.
`test:simd:diff` tests each path by name. It fails, rather than skips, on a
machine that can't run one, so it is a separate task. `test:simd:emulated` runs
the others under QEMU and wasmtime.

### Mutation tests

[cargo-mutants](https://mutants.rs) makes one small change at a time to the core
and expects a test to fail. The full run takes hours, so CI runs it weekly in
eight parts. Pull requests test only the lines they change.

- The run copies `rust/` without `spec/`, so the unit tests hold their own
  golden hashes and pixels.
- A mutant that can't change behaviour is excluded in `rust/.cargo/mutants.toml`
  with the reason. Prefer a test. Match the narrowest pattern, and where the
  reason is a claim about the format, test the claim.
- The property tests are random. Run a single survivor again before acting on it.

### Fuzzing

`fuzz:seeds` writes the starting inputs from the golden vectors. Each target
runs for `FUZZ_SECONDS`, 60 by default. A crash is saved under
`<crate>/fuzz/artifacts/`.

## What every binding must test

Nothing checks this list, so go through it when you add a binding.

| Test | Why |
|---|---|
| All three integration vector files | They are the contract between languages |
| A missing or empty vector file fails | Otherwise the whole check passes with nothing tested |
| An unknown gamut fails | Falling back to sRGB hides the cause |
| Length (21, 32, 108) and size (32, 32, 64 px) at each tier | A test at one tier says nothing about the rest |
| `from_bytes` rejects a wrong length, a reserved tier and a set reserved bit | A hash that is accepted must decode |
| `encode` rejects bad dimensions, a wrong buffer length and a reserved tier | A panic across the language boundary is undefined behaviour |
| Batch encoding respects each picture's tier, and uses the default when none is given | Tier 0 is the smallest, so a zero default silently gives the wrong tier. Go can't leave a field unset, so its zero value is tier 0, and a test says so |
| Tier constants declared locally match the core's | Go and C# declare their own |

TypeScript also has a decoder of its own, for pages that only show placeholders.
Its tests compare it with the WebAssembly one.

## Hooks and CI

[`hk.pkl`](hk.pkl) defines the git hooks, installed with `hk install`. They run
the same tasks as above: formatting, lint fixes and file sizes before a commit,
and `verify` and changed-line mutation tests before a push. To skip the last:
`HK_SKIP_STEPS=mutants-rust git push`.

Each workflow in `.github/workflows/` runs when the files it depends on change.
`ci-repo.yml` always runs. Only CI covers Swift and the machine-specific SIMD
paths.

## File sizes

`mise run check:size` fails if a hand-written file has more than 1000 lines, more
than 500 lines of code that isn't tests, or, for Markdown, more than 500 lines.
It checks staged files before a commit and the whole repository in CI.

## When something fails

- **One language fails a vector:** that language is wrong. Look for rounding
  (halves go away from zero), field order, or a mistyped constant.
- **Every language fails:** the core changed the format. If you did not mean it
  to, undo it.
- **Only CI fails:** compare tool versions with `.mise.toml`.
