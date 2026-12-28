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

The encoder tries every scale code from 1 to the highest. For each, it finds the
code nearest to each of the channel's coefficients (§7.3) and sums the squared
errors of what a decoder would read, in selection order. It keeps the lowest
sum, and the lowest code on a tie.

A channel whose coefficients are all below 1e-10 in magnitude is constant. Its
scale code is 0 and every coefficient code is the centre code.

### 7.3 Coefficients

A code stands for a level between -1 and 1, and the coefficient is the level
times the channel's scale. The levels follow a µ-law, which puts them closer
together near zero. µ is 5 for L and opacity and 8 for a and b.

```
top       = 2^bits - 2
c         = min(code, top) / top * 2 - 1
level     = sign(c) * ((1 + mu)^|c| - 1) / mu
```

There are `2^bits - 1` levels, an odd number, so the centre code
`2^(bits-1) - 1` is exactly 0 and a flat area decodes flat. The highest code is
never written. Decoders MUST read it as the one below.

The encoder picks the code from 0 to `top` with the smallest
`|level * scale - v|`, and the lower code on a tie. `scale` is the decoded scale
of §7.2.
