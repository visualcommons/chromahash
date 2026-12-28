# Transparency, encoding and decoding

## 9. Transparency

An image has alpha if any pixel's alpha is below 255. Then `hasAlpha` is 1 and
opacity is a fourth channel, transformed like the others.

Before the transform, the colour of each cell (§10.2) is blended toward the
mean colour by its transparency:

```
mean   = sum(alpha * lab) / sum(alpha)        0 if nothing is visible
colour = mean * (1 - alpha) + alpha * lab
```

Transparent areas then add no detail of their own.

## 10. Encoding

### 10.1 Steps

The input is a width and height of at least 1, 8-bit RGBA pixels with straight
alpha, a source gamut, and a tier.

1. Compute the aspect byte (§8.1), the natural size (§8.2) and the selection
   order (§6.2).
2. Average the picture onto a small grid (§10.2) and blend it for transparency
   (§9).
3. Transform L, a and b, and opacity if present, over the selected frequencies
   (§6.1). The grid is the raster. Frequencies it cannot hold are 0 (§6.3).
4. Choose the three mean codes together (§10.3). Opacity's is rounded (§7.1).
5. Choose each channel's scale code and coefficient codes (§10.4).
6. Write byte 0, the aspect byte and the other fields in the order of §3.

All sums start at 0 and run in the order given, or else in raster order: rows
from the top, and each row from the left. Rounding depends on it.

### 10.2 Averaging

The grid is `gw = min(w, W)` cells wide and `gh = min(h, H)` high, where
`W` × `H` is the natural size. Cells divide the picture evenly, so a pixel can
belong to several. Its share of a cell, along one side of `n` pixels and `cells`
cells, is an integer:

```
share(pixel, cell) = min((pixel + 1) * cells, (cell + 1) * n) - max(pixel * cells, cell * n)
```

Light is averaged, not colour codes or OKLAB, because that is what the eye does
with detail too small to see:

```
value(pixel) = (red * alpha, green * alpha, blue * alpha, alpha)       red, green, blue in linear light
line(y, cx)  = sum over x of share(x, cx) * value(x, y)
cell(cx, cy) = sum over y of share(y, cy) * line(y, cx) / (w * h)
```

A cell's opacity is its fourth value. Its colour is the other three divided by
the opacity, or 0 if the opacity is 0, converted to OKLAB (§4.2).

### 10.3 Choosing the mean

Rounding L, a and b separately can miss the closest colour, because the decoder
clamps colours outside its gamut. The encoder tries all 27 neighbours:

```
shown(L, a, b) = gamma(clamp(linear sRGB of (clamp(L, 0, 1), a, b), 0, 1))

target = shown(mean)
for dL in [0, -1, +1]:
    for da in [0, -1, +1]:
        for db in [0, -1, +1]:
            codes = (clamp(L0 + dL, 0, 127), clamp(a0 + da, 1, 127), clamp(b0 + db, 1, 127))
            error = squared distance between shown(decode(codes)) and target
            keep codes if error is strictly smaller than the best so far
```

`L0`, `a0` and `b0` are the codes of §7.1.

### 10.4 Choosing the detail

Quantizing each channel directly (§7.2) gives halos, ripples and tints that are
not in the picture. The encoder decodes its own work, corrects what is wrong,
and repeats, 8 times. All of this happens on the grid.

**What a viewer sees.** `seen(L, a, b)` clamps L to 0–1, converts to linear sRGB,
clamps each channel to 0–1, and converts back to OKLAB. `seen(opacity)` clamps to
0–1. The target is `seen` of every cell of the grid.

**What is allowed.** A blur only mixes nearby colours. So for each cell and each
of these six values, the target's lowest and highest value within 8 cells in
both directions, corners included, are the limits:

```
L,  a,  b,  a * d + b * d,  a * d - b * d,  opacity          d = sqrt(1/2)
```

**The correction** of a value `v` with limits `low` and `high` is
`clamp(v, low, high) - v`. For L and opacity it applies directly. Of the four
chroma values only the one with the largest correction counts, the first on a
tie. Its correction, times its two factors, applies to a and b.

**The start** fades each channel's finest detail, which is what looks false
first. `p` is the squared frequency of §6.2, `(cx * H)^2 + (cy * W)^2`, `last`
is that of the channel's last coefficient, and `fade` is 0.1 at tiers 0 and 1 and
0.75 at tier 2.

**Opacity** is not faded, and all of its remaining error is corrected, not just
what is outside the limits. It is clamped at 0 and 1, so amplitudes larger than
the picture's own show a sharper outline.

```
wanted = the coefficients of step 3
wanted[j] *= exp(-(fade * p[j] / last))              for L, a and b

repeat 9 times:
    codes = scale and coefficient codes for wanted   (§7.2, §7.3)
    shown = seen(decode(codes))
    error = sum over cells and channels of (shown - target)^2
          + 64 * sum over cells and channels of correction^2
    keep codes if error is strictly smaller than the best so far
    if opaque: added = corrections
    otherwise: added = corrections, plus target - shown for opacity
    wanted += transform(added)                       without the mean
```

`decode` uses the mean codes already chosen. The error sums take the cells in
raster order and each cell's channels in the order L, a, b, opacity.

## 11. Decoding

### 11.1 Steps

1. Validate the hash (§2.6).
2. Read the header and dequantize the means and scales (§7.1, §7.2).
3. Compute the natural size (§8.2) and the selection order (§6.2).
4. Read each channel's codes. A coefficient is `dequantize(code) * scale`.
5. Drop the coefficients the render cannot hold (§6.4).
6. For each pixel, evaluate each channel (§6.1), adding coefficients in
   selection order. Clamp L to 0–1, convert to linear light in the output gamut
   (§4.2), clamp each channel to 0–1, and look up the 8-bit level (§12.6).
   Alpha is `round(255 * clamp(opacity, 0, 1))`, or 255 without `hasAlpha`.

### 11.2 Average colour

The mean codes alone give the average colour: convert `(clamp(L, 0, 1), a, b)`
as in step 6, always to sRGB. Alpha is `round(255 * mean opacity)`.

### 11.3 Smaller renders

A decoder SHOULD offer a render capped to a maximum width and height. Its size
is `(min(W, maxW), min(H, maxH))`, so it never upscales. §6.4 makes it a softer
picture rather than an aliased one.
