# Golden test vectors

Every implementation must reproduce these exactly. The Rust core generates them:

```sh
cargo test --manifest-path rust/Cargo.toml -- --ignored generate_test_vectors --nocapture
```

Each file is a list of `{ "name", "input", "expected" }`. Byte arrays are lists
of integers from 0 to 255.

| File | Checks | Specification |
|---|---|---|
| `integration-encode.json` | Picture to hash and mean colour, at tiers 0 to 2 | §10 |
| `integration-decode.json` | Hash to pixels at the natural size | §11 |
| `integration-decode-capped.json` | Hash to pixels within a size limit | §11 |
| `integration-decode-to.json` | Hash to pixels in Display P3 and Adobe RGB. A case with `max_width` and `max_height` is limited to that size | §5.2, §11 |
| `unit-validate.json` | Which byte strings are accepted, and the error for the rest | §2.6 |
| `unit-color.json` | RGB to OKLAB and back | §4, §5 |
| `unit-selection.json` | Which frequencies a hash stores, in order | §6 |
| `unit-mulaw.json` | Coefficient codes | §7 |
| `unit-aspect.json` | Aspect byte and decoded size | §8 |
| `unit-bitpack.json` | Reading and writing bit fields | §3 |
| `unit-cbrt.json` | The portable cube root | §12 |

Every language replays the integration files. The Rust core and
[`validate.py`](../validate.py) check the unit files.
