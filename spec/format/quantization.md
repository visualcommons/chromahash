# Quantization

## 7. Codes

### 7.1 Means

| Channel | Bits | Encode | Decode |
|---|---|---|---|
| L | 7 | `round(127 * clamp(v, 0, 1))` | `code / 127` |
| a | 7 | `round(64 + 63 * clamp(v / 0.35, -1, 1))` | `(code - 64) / 63 * 0.35` |
| b | 7 | `round(64 + 63 * clamp(v / 0.33, -1, 1))` | `(code - 64) / 63 * 0.33` |
| Opacity | 5 | `round(31 * clamp(v, 0, 1))` | `code / 31` |

The encoder then adjusts the L, a and b codes together (§10.3).

Code 64 is exactly neutral, so a grey image stays grey. Code 0 is never written
for a or b, but decodes by the same formula. The ranges 0.35 and 0.33 just cover
sRGB, Display P3 and Adobe RGB.

### 7.2 Scales

A channel's scale is the largest coefficient magnitude its codes can express.

| Channel | Bits | Decode |
|---|---|---|
| L | 6 | `code / 63 * 0.5` |
| a | 6 | `code / 63 * 0.125` |
| b | 5 | `code / 31 * 0.125` |
| Opacity | 4 | `code / 15 * 0.5` |

For L, a and b, the encoder tries every scale code from 1 to the highest. For
each, it quantizes all of the channel's coefficients (§7.3) and sums the squared
errors of what a decoder would reconstruct. It keeps the lowest sum, and the
lowest code on a tie.

For opacity, the encoder rounds the largest magnitude:
`round(15 * clamp(peak / 0.5, 0, 1))`.

A channel whose coefficients are all below 1e-10 in magnitude is constant. Its
scale code is 0 and every coefficient code is the centre code.

### 7.3 Coefficients

Coefficients are companded with µ-law, which gives small values finer steps.
µ is 5 for L and opacity and 8 for a and b.

```
top           = 2^bits - 2
compress(v)   = sign(v) * ln(1 + mu * |v|) / ln(1 + mu)
expand(c)     = sign(c) * ((1 + mu)^|c| - 1) / mu

quantize(v)   = clamp(round((compress(clamp(v, -1, 1)) + 1) / 2 * top), 0, top)
dequantize(q) = expand(min(q, top) / top * 2 - 1)
```

There are `2^bits - 1` levels, an odd number, so the centre code
`2^(bits-1) - 1` is exactly 0 and a flat area decodes flat. The highest code is
never written. Decoders MUST read it as the one below.

For L, a and b, `quantize` gives a first guess only. The levels are unevenly
spaced, so the guess is not always the nearest value. The encoder tries offsets
0, -1, +1, -2 and +2 from it, in that order and clamped to between 0 and `top`,
and keeps the first with the smallest `|dequantize(q) * scale - v|`. Here `scale` is
the decoded scale of §7.2.

For opacity, the code is `quantize(v / peak)`, with no search and with the
unrounded peak.
