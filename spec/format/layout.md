# Conventions and binary layout

## 2. Conventions

"MUST", "SHOULD" and "MAY" have their usual meaning (RFC 2119).

### 2.1 Notation

- `a .. b` includes `a` and excludes `b`.
- `>>` on a signed integer is an arithmetic shift, which rounds down.
- Field values are unsigned integers.

### 2.2 Rounding

`round` always rounds halves away from zero:

```
round(x) = floor(x + 0.5)    for x >= 0
round(x) = ceil(x - 0.5)     for x < 0
```

### 2.3 Precision

All arithmetic is IEEE 754 binary64, without fused multiply-add. Logarithms,
powers, cosines and cube roots MUST be computed as §12.6 describes, because the
platform's own functions differ in the last bit.

### 2.4 Cube roots

Colours outside the sRGB gamut give negative cone responses, so the cube root is
signed: `cbrt(x) = sign(x) * |x|^(1/3)`.

### 2.5 Byte 0

| Bits | Field | Meaning |
|---|---|---|
| 0–2 | `version` | Format generation. This document describes `1`. |
| 3–5 | `tier` | `0`, `1` or `2`. Codes `3` to `7` are reserved. |
| 6 | `hasAlpha` | The hash carries an opacity channel. |
| 7 | reserved | MUST be 0. |

Tier codes are ordered by size, so a larger code is never a smaller hash. The
default tier is code **1**, not 0.

A change that alters how existing hashes decode increments `version`.

### 2.6 Validation

A decoder MUST reject a byte string unless all of these hold:

1. It has at least 2 bytes.
2. `version` is `1`, or `0` with `tier` 0. Version 1 changed the order of
   frequencies at tiers 1 and 2 (§6.2), and nothing at tier 0.
3. `tier` is not reserved.
4. The reserved bit is 0.
5. Its length is exactly the length §3.5 gives for `tier` and `hasAlpha`.

Every string that passes decodes. There is no checksum: a flipped bit can give a
wrong picture, but never a failure.

Unused bits at the end of the last byte are padding. Encoders MUST write 0 and
decoders MUST ignore them.

### 2.7 Constants

Every constant is in [`constants.py`](../constants.py).

## 3. Binary layout

Fields follow each other without gaps, least significant bit first (§12.6).

### 3.1 Header

| Bits | Field | Width |
|---|---|---|
| 0–7 | byte 0 (§2.5) | 8 |
| 8–15 | aspect ratio (§8) | 8 |
| 16–22 | L mean | 7 |
| 23–29 | a mean | 7 |
| 30–36 | b mean | 7 |
| 37–42 | L scale | 6 |
| 43–48 | a scale | 6 |
| 49–53 | b scale | 5 |

With `hasAlpha`, two more fields follow: the mean opacity (5 bits) and the
opacity scale (4 bits).

### 3.2 Coefficients

After the header come the coefficient codes: all of L, then a, then b, then
opacity. Each channel's codes are in the selection order of §6.2.

Each cell is *count × bits*. The chroma column applies to a and to b.

| Tier | Mode | L | a, b | Opacity |
|---|---|---|---|---|
| 0 | opaque | 19 × 4 | 6 × 3 | |
| 0 | alpha | 12 × 4 | 1 × 3 | 16 × 3 |
| 1 | opaque | 28 × 4 | 15 × 3 | |
| 1 | alpha | 22 × 4 | 3 × 3 | 28 × 3 |
| 2 | opaque | 104 × 5 | 36 × 4 | |
| 2 | alpha | 88 × 4 | 12 × 3 | 112 × 3 |

With alpha, most of the budget goes to opacity, because the outline is most of
what a cut-out shows. Colour detail inside it matters much less.

### 3.4 Text form

A hash is binary, and this format defines no text form. Any encoding that keeps
the bytes works, such as Base64 or hex.

### 3.5 Length

```
bits   = 54 + (9 if hasAlpha) + L.count * L.bits + 2 * C.count * C.bits + A.count * A.bits
length = ceil(bits / 8)
```

| Tier | Opaque | Alpha |
|---|---|---|
| 0 | 166 bits, 21 bytes | 165 bits, 21 bytes |
| 1 | 256 bits, 32 bytes | 253 bits, 32 bytes |
| 2 | 862 bits, 108 bytes | 823 bits, 103 bytes |

Tiers also set the render size. A tier's **render level** is
`max(0, tier - 1)`, so tiers 0 and 1 share level 0. The natural render's long
edge is `32 << level` pixels (§8.2).
