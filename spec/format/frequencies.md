# Frequencies and aspect ratio

## 6. Transform

### 6.1 Cosine transform

Each channel is one cosine transform over the whole image; there are no blocks.
For a raster of `w` × `h`:

```
basis(cx, cy, x, y) = cos(pi / w * cx * (x + 0.5)) * cos(pi / h * cy * (y + 0.5))
F(cx, cy)           = sum over the raster of value * basis / (w * h)
```

`F(0, 0)` is the channel's mean. The inverse, at any raster size, is:

```
value(x, y) = mean + sum over coefficients of F * basis * (cx > 0 ? 2 : 1) * (cy > 0 ? 2 : 1)
```

### 6.2 Selection order

Which frequencies a hash carries follows from its aspect byte and tier alone, so
the hash does not list them. Every channel takes a prefix of one order.

Each tier has two weights, `A` against diagonal frequencies and `H` against those
that change from left to right:

| Tier | `A` | `H` |
|---|---|---|
| 0 | 4915 | 614 |
| 1, 2 | 0 | 0 |

Candidates are every `(cx, cy)` with `0 <= cx < W` and `0 <= cy < H`, except
`(0, 0)`, where `(W, H)` is the natural render size (§8.2). They are sorted by
ascending `(key, cx, cy)`, where:

```
key(cx, cy):
    s = (cx * H)^2
    t = (cy * W)^2
    p = s + t
    x = trunc((s - t) * 4096 / p)             toward zero
    u = (4096 + A) * 4096 - ((A * x * x) >> 12)
    v = 4096 * 4096 + H * x
    return p * ((u * v) >> 32)
```

Everything is an integer below 2^53, so an IEEE double holds it exactly.

`p` is the squared spatial frequency, so low frequencies come first. At tiers 1
and 2 nothing else counts: `key` is `p * 65536`. At tier 0 the other two factors
adjust it by direction:

- Diagonal frequencies are pushed back by up to a factor of 2.2 (4915 is 1.2 in
  Q12). The eye is less sensitive to them.
- Frequencies that change from left to right are pushed back by up to 15%, and
  those that change from top to bottom are brought forward by as much (614 is
  0.15 in Q12). So a landscape image and the same image turned on its side do
  not select mirrored sets.

On a square image the order starts `(0,1) (1,0) (0,2) (1,1)` at tier 0, and
`(0,1) (1,0) (1,1) (0,2)` at tiers 1 and 2.

`python3 spec/selection.py ASPECT TIER COUNT` prints any order.

### 6.3 Frequencies the source cannot hold

If `cx >= gw` or `cy >= gh` for the encoder's grid of `gw` × `gh` cells (§10.2),
the coefficient it wants is exactly 0. This only happens when the picture is
smaller than the natural size. It has no such detail, and the sum would give a
copy of a lower frequency.

### 6.4 Frequencies the render cannot hold

When rendering at `w` × `h` pixels, the decoder MUST skip every coefficient with
`cx >= w` or `cy >= h`. This only happens below the natural size (§11.3).

## 8. Aspect ratio

### 8.1 Aspect byte

```
byte  = clamp(round((log2(w / h) + 4) / 8 * 255), 0, 255)
ratio = 2^(byte / 255 * 8 - 4)
```

This covers 1:16 to 16:1 with an error of at most 1.1%. More extreme images are
clamped. A square is byte 128, which decodes to 1.011.

`log2(x)` is `ln(x) / ln(2)`, with `ln` from §12.6.

### 8.2 Natural render size

```
if ratio > 1:  (W, H) = (32, max(round(32 / ratio), 1))
else:          (W, H) = (max(round(32 * ratio), 1), 32)
natural size = (W << level, H << level)       level = max(0, tier - 1)
```

The rounded size is doubled. Rounding `64 / ratio` instead gives a different
grid for many ratios, and so a different selection order. The short side is
never below 2 pixels, and every tier's counts fit the smallest grid.
