# ChromaHash format specification

**Status:** stable from release 0.8.0. `version` field: `1`.

A ChromaHash is a 21 to 108 byte string that decodes to a small, soft preview of
an image, for display while the real image loads. It stores the image's mean
colour and its strongest low frequencies in OKLAB, and nothing else.

| Tier | Code | Bytes, opaque | Bytes, with alpha | Natural render, long edge |
|---|---|---|---|---|
| Compact | 0 | 21 | 21 | 32 px |
| Default | 1 | 32 | 32 | 32 px |
| Highest | 2 | 108 | 103 | 64 px |

## 1. Goals

In order of priority:

1. **Look right.** Colours, brightness and main shapes match the original.
2. **Lay out right.** The decoded aspect ratio is within 1.1% of the original,
   from 1:16 to 16:1.
3. **Same bytes everywhere.** Every implementation encodes an image to the same
   hash and decodes a hash to the same pixels.
4. **Simple to decode.** No tables, no training data, no image codec.
5. **Predictable size.** Byte 0 gives the length, and a hash that passes the
   checks in [§2.6](format/layout.md#26-validation) always decodes.

## Compatibility

**Decoding is permanent.** A hash made by release 0.8.0 or later decodes to the
same pixels in every later release, in each output gamut. If a new format is ever
needed it gets a new `version`, and decoders keep reading this one. CI holds the
decode vectors to that ([`check-decode-compat.py`](../tools/ci/check-decode-compat.py)).

**Encoding may improve.** A later release may choose better codes for the same
picture, in a hash that every decoder already reads. All languages of one release
still give the same bytes, but two releases may not. So don't use a hash to tell
whether two pictures are the same.

Hashes made before 0.8.0 are not covered.

## Contents

The specification is split by topic. Section numbers are fixed, and the source
code cites them.

| File | Sections |
|---|---|
| [`format/layout.md`](format/layout.md) | 2 Conventions and validation · 3 Binary layout |
| [`format/color.md`](format/color.md) | 4 Colour space · 5 Source and output gamuts |
| [`format/frequencies.md`](format/frequencies.md) | 6 Transform and selection order · 8 Aspect ratio |
| [`format/quantization.md`](format/quantization.md) | 7 Codes for means, scales and coefficients |
| [`format/algorithms.md`](format/algorithms.md) | 9 Transparency · 10 Encoding · 11 Decoding |
| [`format/arithmetic.md`](format/arithmetic.md) | 12 Constants and portable arithmetic |

## What decides a disagreement

1. [`test-vectors/`](test-vectors/): every implementation must reproduce them.
2. [`constants.py`](constants.py): every constant and matrix.
3. This text.

[`reference.py`](reference.py) is the whole format in about 350 lines of Python,
written from this text alone. [`validate.py`](validate.py) checks that it
reproduces every vector, derives the matrices from first principles, and
compares every constant with the Rust and TypeScript sources. It needs only
Python:

```sh
python3 spec/validate.py
```

[`RATIONALE.md`](RATIONALE.md) explains why the format is the way it is.
