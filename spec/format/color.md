# Colour

## 4. OKLAB

All colour is stored in OKLAB. It is close to perceptually uniform, so evenly
spaced codes give evenly visible steps. It is also absolute: the same physical
colour has the same coordinates whatever gamut it came from, so a hash carries
no gamut flag.

### 4.2 Conversion

Encoding, from 8-bit source values:

```
linear   = eotf[gamut](value / 255)           per channel, §5.3
lms      = M1[gamut] * linear
[L, a, b] = M2 * cbrt(lms)
```

Decoding:

```
lms      = (M2_INV * [L, a, b]) ^ 3           per component
linear   = M1_INV[output] * lms
```

The matrices are in [`constants.py`](../constants.py).

## 5. Gamuts

### 5.1 Sources

An encoder accepts sRGB, Display P3, Adobe RGB, BT.2020 with the PQ curve, and
ProPhoto RGB. The mean-colour fields cover every colour of sRGB, Display P3 and
Adobe RGB (§7.1). More saturated sources are clamped.

### 5.2 Outputs

A decoder renders to sRGB by default, and MAY render to Display P3 or Adobe RGB.
It MUST refuse any other output gamut, and never return pixels in a different
one than was asked for. BT.2020 and ProPhoto RGB are not outputs, because the
stored chroma range is sized for these three (§7.1) and encoding removes HDR
brightness (§5.3).

A colour outside the output gamut is clamped per channel in linear light. That
keeps it as saturated as the display allows, which is what the display does with
the original image.

### 5.3 Transfer curves

| Gamut | To linear light |
|---|---|
| sRGB, Display P3 | `x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055)^2.4` |
| Adobe RGB | `x^2.2` |
| ProPhoto RGB | `x^1.8` |
| BT.2020 | PQ, then tone-mapped, below |

SDR content with BT.2020 primaries is not covered: the BT.2020 gamut always
means PQ.

PQ sources are tone-mapped to SDR with a fixed operator, so that every encoder
gives the same bytes:

```
n     = x^(1 / 78.84375)
y     = (max(n - 0.8359375, 0) / (18.8515625 - 18.6875 * n))^(1 / 0.1593017578125)
l     = y * 10000 / 203                       203 cd/m2 is reference white
result = l / (1 + l)
```

From linear light, for output:

| Gamut | Curve |
|---|---|
| sRGB, Display P3 | `x <= 0.0031308 ? 12.92 * x : 1.055 * x^(1 / 2.4) - 0.055` |
| Adobe RGB | `x^(1 / 2.2)` |
